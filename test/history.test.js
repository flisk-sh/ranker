import { expect, test } from 'bun:test';
import { DAYS, clean, run, starHistory } from '../scripts/history.mjs';
import { handle } from '../src/index.js';
import { fakeD1 } from './fake-d1.js';
import { fakeGithub } from './fixtures.js';

const NOW = Date.UTC(2026, 11, 5, 12); // 2026-12-05 12:00 UTC
const DAY = 864e5;
const midnight = (d) => Date.parse(d + 'T00:00:00Z');
const TODAY = '2026-12-05';
const daysAgo = (n) => new Date(midnight(TODAY) - n * DAY).toISOString().slice(0, 10);

// n stars with times spread from `from` to `to` (ms), oldest first, like GitHub's stargazer list.
const stars = (n, from, to) => Array.from({ length: n }, (_, i) => Math.round(from + ((to - from) * i) / Math.max(1, n - 1)));
const countBefore = (list, t) => list.filter((x) => x < t).length;

// A GitHub that serves /repos/<repo> and /repos/<repo>/stargazers from star time lists. `calls` counts the requests.
function github(repos, { status = {} } = {}) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const m = /^\/repos\/([^/]+\/[^/]+)(\/stargazers)?$/.exec(u.pathname);
    if (m[1] === 'octocat/Hello-World' && !status[m[1]]) return new Response('{}'); // the canary repo exists
    if (status[m[1]]) return new Response(JSON.stringify({ message: status[m[1]].message }), status[m[1]]);
    const list = repos[m[1]];
    if (!list) return new Response('{}', { status: 404 });
    if (!m[2]) return new Response(JSON.stringify({ stargazers_count: list.length, forks_count: 7 }));
    const per = Number(u.searchParams.get('per_page')), pg = Number(u.searchParams.get('page'));
    return new Response(JSON.stringify(list.slice((pg - 1) * per, pg * per).map((t) => ({ starred_at: new Date(t).toISOString() }))));
  };
  return { f, calls };
}

test('starHistory counts the stars at the end of each day, exactly, with few reads', async () => {
  // 5,000 stars: 2,000 in the last day, 1,500 the day before, 1,000 the day before that, the rest earlier over 30 days.
  const t0 = midnight(TODAY);
  const list = [...stars(500, t0 - 30 * DAY, t0 - 3 * DAY), ...stars(1000, t0 - 3 * DAY, t0 - 2 * DAY), ...stars(1500, t0 - 2 * DAY, t0 - DAY), ...stars(2000, t0 - DAY, t0 + 0.5 * DAY)];
  const gh = github({ 'a/big': list });
  const get = async (url) => (await gh.f(url)).json();
  const h = await starHistory('a/big', list.length, get, { today: TODAY });
  expect(h).toHaveLength(DAYS);
  h.forEach((x, i) => expect(x).toEqual({ day: daysAgo(i + 1), stars: countBefore(list, midnight(daysAgo(i + 1)) + DAY) }));
  expect(gh.calls.length).toBeLessThan(DAYS * 6); // 50 pages: about 6 reads a boundary at worst, fewer as the pages are shared
});

test('starHistory stops at the first day with no stars and handles a repo younger than the window', async () => {
  const t0 = midnight(TODAY);
  const list = stars(250, t0 - 2.5 * DAY, t0 + 0.2 * DAY); // first star two and a half days ago
  const gh = github({ 'a/new': list });
  const h = await starHistory('a/new', list.length, async (u) => (await gh.f(u)).json(), { today: TODAY });
  // The first star is on day -3 (at noon), so day -3 ends above 0 and day -4 is the first with 0: the baseline before every star.
  expect(h.map((x) => x.day)).toEqual([daysAgo(1), daysAgo(2), daysAgo(3), daysAgo(4)]);
  expect(h[3].stars).toBe(0); // so the first day's stars all count as gained, in the weekly rank too
  expect(h[2].stars).toBeGreaterThan(0);
  expect(h[0].stars).toBe(countBefore(list, t0));
  expect(h[1].stars).toBe(countBefore(list, t0 - DAY));
});

test('starHistory copes with a list shorter than the star count says (unstarred since)', async () => {
  const t0 = midnight(TODAY);
  const list = stars(130, t0 - 3 * DAY, t0 - 0.5 * DAY);
  const gh = github({ 'a/x': list });
  const h = await starHistory('a/x', 400, async (u) => (await gh.f(u)).json(), { today: TODAY });
  expect(h[0].stars).toBe(130);
});

// ---- run: against the real Worker handler and a fake GitHub
function ranker(vars = { INGEST_KEY: 'k' }) {
  const env = { DB: fakeD1(), ...vars };
  const deps = { fetch: fakeGithub({}, {}), now: () => NOW };
  const call = (path, init) => handle(new Request('https://ranker.flisk.si' + path, init), env, deps);
  const fetchFn = (url, init) => (String(url).startsWith('https://ranker.flisk.si') ? call(new URL(url).pathname + new URL(url).search, init) : null);
  const add = (slug, repo, extra = {}) => {
    env.DB.raw.run('INSERT INTO products (slug, repo, name, created, history) VALUES (?,?,?,?,?)', [slug, repo, slug, extra.created ?? NOW, extra.history ?? 0]);
    // What a new product has: today's snapshot, and the hourly ingest's baseline for yesterday at the same count.
    env.DB.raw.run('INSERT INTO snapshots VALUES (?,?,?,0)', [slug, TODAY, extra.now ?? 1000]);
    env.DB.raw.run('INSERT INTO snapshots VALUES (?,?,?,0)', [slug, daysAgo(1), extra.now ?? 1000]);
  };
  return { env, deps, call, fetchFn, add };
}
const both = (r, gh) => (url, init) => (String(url).startsWith('https://api.github.com') ? gh.f(url, init) : r.fetchFn(url, init));
const days = (r, slug) => r.env.DB.raw.query('SELECT day, stars FROM snapshots WHERE slug = ? ORDER BY day').all(slug);

test('run backfills a new repo, replaces its fake baseline, leaves today alone, and marks it done', async () => {
  const t0 = midnight(TODAY);
  const list = [...stars(200, t0 - 20 * DAY, t0 - 1), ...stars(800, t0, t0 + 0.4 * DAY)]; // 800 stars since yesterday's end
  const r = ranker();
  r.add('a-hot', 'a/hot', { now: 1000 });
  const gh = github({ 'a/hot': list });
  const out = await run({ fetchFn: both(r, gh), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} });
  expect(out).toMatchObject({ todo: 1, saved: 1, retry: 0 });
  const rows = days(r, 'a-hot');
  expect(rows.find((x) => x.day === TODAY).stars).toBe(1000); // untouched
  expect(rows.find((x) => x.day === daysAgo(1)).stars).toBe(200); // the baseline was 1000, the real count at the end of yesterday is 200
  expect(r.env.DB.raw.query('SELECT history FROM products').get().history).toBe(1);
  // done: the next run has nothing to do and makes no GitHub call
  gh.calls.length = 0;
  expect(await run({ fetchFn: both(r, gh), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} })).toMatchObject({ todo: 0, calls: 0 });
  expect(gh.calls).toHaveLength(0);
});

test('after the backfill the daily and weekly rank use the real gain', async () => {
  const t0 = midnight(TODAY);
  const list = [...stars(200, t0 - 20 * DAY, t0 - 1), ...stars(800, t0, t0 + 0.4 * DAY)];
  const r = ranker();
  r.add('a-hot', 'a/hot', { now: 1000 });
  r.add('b-calm', 'b/calm', { now: 5000, history: 1 });
  r.env.DB.raw.run('UPDATE snapshots SET stars = 4990 WHERE slug = ? AND day = ?', ['b-calm', daysAgo(1)]); // +10 today
  const trending = async (p) => (await (await r.call(`/api/trending?period=${p}`)).json()).find((x) => x.slug === 'a-hot');
  expect((await trending('daily')).gain).toBe(0); // before: only what it gained since it was found
  await run({ fetchFn: both(r, github({ 'a/hot': list })), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} });
  r.deps.now = () => NOW + 20 * 60000; // the catalog keeps its copy for a few minutes after a write
  expect((await trending('daily')).gain).toBe(800);
  expect((await trending('daily')).rank).toBe(1);
  expect((await trending('weekly')).gain).toBe(1000 - countBefore(list, midnight(daysAgo(6)))); // the stars it had at the end of the day a week ago
});

test('run stops cleanly when the call budget is spent, and the unfinished repo is retried next run', async () => {
  const t0 = midnight(TODAY);
  const mk = () => stars(3000, t0 - 10 * DAY, t0 + 0.1 * DAY);
  const one = ranker();
  one.add('a-one', 'a/one');
  const cost = (await run({ fetchFn: both(one, github({ 'a/one': mk() })), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} })).calls;
  const r = ranker();
  r.add('a-one', 'a/one', { created: NOW });
  r.add('b-two', 'b/two', { created: NOW - 1000 });
  const gh = github({ 'a/one': mk(), 'b/two': mk() });
  const out = await run({ fetchFn: both(r, gh), base: 'https://ranker.flisk.si', key: 'k', now: NOW, budget: cost + 2, log() {} });
  expect(out.stopped).toBe('call budget spent');
  expect(out.calls).toBe(cost + 2);
  expect(out.saved).toBe(1); // newest first: a/one finished, b/two did not and is not marked
  expect(r.env.DB.raw.query("SELECT history FROM products WHERE slug = 'b-two'").get().history).toBe(0);
  expect(r.env.DB.raw.query("SELECT history FROM products WHERE slug = 'a-one'").get().history).toBe(1);
});

test('run stops on a GitHub rate limit, and marks a missing or blocked repo done so it is not retried every hour', async () => {
  const r = ranker();
  r.add('a-gone', 'a/gone', { created: NOW });
  r.add('b-blocked', 'b/blocked', { created: NOW - 1 });
  const gh = github({}, { status: { 'b/blocked': { status: 403, message: 'Repository access blocked' } } });
  const logs = [];
  const out = await run({ fetchFn: both(r, gh), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log: (m) => logs.push(m) });
  expect(out.saved).toBe(2);
  expect(r.env.DB.raw.query('SELECT COUNT(*) AS n FROM products WHERE history = 0').get().n).toBe(0);
  expect(days(r, 'a-gone').find((x) => x.day === daysAgo(1)).stars).toBe(1000); // nothing written
  const limited = ranker();
  limited.add('c-lim', 'c/lim');
  const rl = github({}, { status: { 'c/lim': { status: 403, headers: { 'x-ratelimit-remaining': '0' } } } });
  const o2 = await run({ fetchFn: both(limited, rl), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} });
  expect(o2.stopped).toBe('GitHub rate limit');
  expect(limited.env.DB.raw.query('SELECT history FROM products').get().history).toBe(0);
});

test('run fails without the ingest key', async () => {
  await expect(run({ key: '', log() {} })).rejects.toThrow(/INGEST_KEY/);
});

// ---- the Worker endpoints
test('history-todo needs the key, validates limit, and lists only open repos, newest first', async () => {
  const r = ranker();
  r.add('old-one', 'o/one', { created: 1 });
  r.add('new-one', 'n/one', { created: 2 });
  r.add('done-one', 'd/one', { history: 1 });
  r.env.DB.raw.run('INSERT INTO products (slug, repo, name, created, history) VALUES (?,?,?,?,0)', ['site-x-com', 'site/x.com', 'x', 3]);
  const authed = { headers: { authorization: 'Bearer k' } };
  expect((await r.call('/api/history-todo')).status).toBe(401);
  expect((await r.call('/api/history-todo?limit=0', authed)).status).toBe(400);
  expect((await r.call('/api/history-todo?limit=abc', authed)).status).toBe(400);
  expect(await (await r.call('/api/history-todo', authed)).json()).toEqual([{ slug: 'new-one', repo: 'n/one' }, { slug: 'old-one', repo: 'o/one' }]);
  expect((await (await r.call('/api/history-todo?limit=1', authed)).json())).toHaveLength(1);
});

test('ingest-history needs the key, never writes today or the future or junk, and only for open products', async () => {
  const r = ranker();
  r.add('a-open', 'a/open');
  r.add('b-done', 'b/done', { history: 1 });
  const body = { rows: [
    { slug: 'a-open', days: [
      { day: daysAgo(2), stars: 10, forks: 1 }, { day: daysAgo(3), stars: 5 },
      { day: TODAY, stars: 99999 }, { day: '2026-12-06', stars: 5 }, { day: '2025-01-01', stars: 5 },
      { day: 'nope', stars: 5 }, { day: daysAgo(4), stars: -1 }, { day: daysAgo(5), stars: 1.5 }, null,
    ] },
    { slug: 'b-done', days: [{ day: daysAgo(2), stars: 7 }] },
    { slug: 'ghost', days: [{ day: daysAgo(2), stars: 7 }] },
  ] };
  expect((await r.call('/api/ingest-history', { method: 'POST', body: JSON.stringify(body) })).status).toBe(401);
  const res = await r.call('/api/ingest-history', { method: 'POST', headers: { authorization: 'Bearer k' }, body: JSON.stringify(body) });
  expect(await res.json()).toEqual({ saved: 1, skipped: 2, days: 2 });
  expect(days(r, 'a-open')).toEqual([{ day: daysAgo(3), stars: 5 }, { day: daysAgo(2), stars: 10 }, { day: daysAgo(1), stars: 1000 }, { day: TODAY, stars: 1000 }]);
  expect(days(r, 'b-done').map((x) => x.stars)).toEqual([1000, 1000]);
  expect(r.env.DB.raw.query("SELECT history FROM products WHERE slug = 'a-open'").get().history).toBe(1);
  // a second post for the same product writes nothing
  const again = await r.call('/api/ingest-history', { method: 'POST', headers: { authorization: 'Bearer k' }, body: JSON.stringify({ rows: [{ slug: 'a-open', days: [{ day: daysAgo(2), stars: 1 }] }] }) });
  expect(await again.json()).toEqual({ saved: 0, skipped: 1, days: 0 });
  expect(days(r, 'a-open').find((x) => x.day === daysAgo(2)).stars).toBe(10);
});

test('ingest-history with no rows or empty days is fine, and an empty days marks the product done', async () => {
  const r = ranker();
  r.add('a-open', 'a/open');
  const post = (b) => r.call('/api/ingest-history', { method: 'POST', headers: { authorization: 'Bearer k' }, body: JSON.stringify(b) });
  expect(await (await post({})).json()).toEqual({ saved: 0, skipped: 0, days: 0 });
  expect(await (await post({ rows: [{ slug: 'a-open', days: [] }] })).json()).toEqual({ saved: 1, skipped: 0, days: 0 });
  expect(r.env.DB.raw.query('SELECT history FROM products').get().history).toBe(1);
});

test('a new product submitted through the API is open for backfill, a website-only one is not', async () => {
  const env = { DB: fakeD1(), INGEST_KEY: 'k' };
  const deps = { fetch: fakeGithub({ 'a/run': { stars: 10 } }, {}), now: () => NOW };
  const call = (path, init) => handle(new Request('https://ranker.flisk.si' + path, init), env, deps);
  await call('/api/submit', { method: 'POST', body: JSON.stringify({ url: 'https://github.com/a/run' }) });
  expect((await call('/api/history-todo', { headers: { authorization: 'Bearer k' } }).then((x) => x.json())).map((x) => x.slug)).toEqual(['a-run']);
});

test('run ignores a repo name from the server that is not owner/name, so nothing odd reaches a URL or the log', async () => {
  const gh = github({});
  const bad = [{ slug: 'x', repo: 'a/b\nFAKE LOG LINE' }, { slug: 'y', repo: '../../etc/passwd' }, { slug: 'z', repo: 5 }, null];
  const fetchFn = async (url, init) => (String(url).includes('/api/history-todo') ? new Response(JSON.stringify(bad)) : gh.f(url, init));
  const logs = [];
  const out = await run({ fetchFn, base: 'https://ranker.flisk.si', key: 'k', now: NOW, log: (m) => logs.push(m) });
  expect(out).toMatchObject({ todo: 0, calls: 0 });
  expect(gh.calls).toHaveLength(0);
  expect(logs.join('\n')).not.toContain('FAKE LOG LINE');
  const notList = async (url, init) => (String(url).includes('/api/history-todo') ? new Response('{"x":1}') : gh.f(url, init));
  expect(await run({ fetchFn: notList, base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} })).toMatchObject({ todo: 0 });
});

test('clean makes one safe log line: no newline, no colon (::command), no markup, bounded', () => {
  expect(clean('::set-output name=x::y')).toBe('??set-output name?x??y');
  expect(clean('a/b\n::error::boom')).toBe('a/b???error??boom');
  expect(clean('<img src=x>')).toBe('?img src?x?');
  expect(clean('ok/name-1.2_x, fine')).toBe('ok/name-1.2_x, fine');
  expect(clean('x'.repeat(500))).toHaveLength(160);
});

test('a 403 that is about the token stops the run and fails it, and marks nothing done (the Actions token cannot list other repos\' stargazers)', async () => {
  const t0 = midnight(TODAY);
  const r = ranker();
  r.add('a-one', 'a/one', { created: NOW });
  r.add('b-two', 'b/two', { created: NOW - 1 });
  const refusing = async (url, init) => {
    if (/stargazers/.test(url)) return new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), { status: 403 });
    return github({ 'a/one': stars(300, t0 - 5 * DAY, t0), 'b/two': stars(300, t0 - 5 * DAY, t0) }).f(url, init);
  };
  const logs = [];
  await expect(run({ fetchFn: both(r, { f: refusing }), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log: (m) => logs.push(m) })).rejects.toThrow(/STARGAZERS_TOKEN/);
  expect(r.env.DB.raw.query('SELECT COUNT(*) AS n FROM products WHERE history = 0').get().n).toBe(2); // nothing marked done
  expect(logs.join('\n')).toContain('stopped: GitHub refused the token');
});

test('a 403 that says rate limit stops the run without failing it, even with no rate limit headers', async () => {
  const r = ranker();
  r.add('c-lim', 'c/lim');
  const gh = github({}, { status: { 'c/lim': { status: 403, message: 'You have exceeded a secondary rate limit.' } } });
  const out = await run({ fetchFn: both(r, gh), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log() {} });
  expect(out.stopped).toBe('GitHub rate limit');
  expect(r.env.DB.raw.query('SELECT history FROM products').get().history).toBe(0);
});

test('a 404 on a repo is the repo\'s own when a repo that always exists answers; marked done without history', async () => {
  const r = ranker();
  r.add('a-gone', 'a/gone', { created: NOW });
  const gh = github({});
  const logs = [];
  const out = await run({ fetchFn: both(r, gh), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log: (m) => logs.push(m) });
  expect(out.saved).toBe(1);
  expect(r.env.DB.raw.query('SELECT COUNT(*) AS n FROM products WHERE history = 0').get().n).toBe(0);
  expect(gh.calls.some((u) => u.endsWith('octocat/Hello-World'))).toBe(true);
});

test('a 404 on every repo, with a canary that is 404 too (a token that sees nothing), fails the run and marks nothing done', async () => {
  const r = ranker();
  r.add('a-one', 'a/one', { created: NOW });
  r.add('b-two', 'b/two', { created: NOW - 1 });
  const blind = async () => new Response('{"message":"Not Found"}', { status: 404 });
  const logs = [];
  await expect(run({ fetchFn: both(r, { f: blind, calls: [] }), base: 'https://ranker.flisk.si', key: 'k', now: NOW, log: (m) => logs.push(m) })).rejects.toThrow(/STARGAZERS_TOKEN/);
  expect(r.env.DB.raw.query('SELECT COUNT(*) AS n FROM products WHERE history = 0').get().n).toBe(2);
  expect(logs.join('\n')).toContain('stopped: GitHub refused the token');
});
