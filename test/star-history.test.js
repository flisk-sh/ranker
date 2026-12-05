import { test, expect } from 'bun:test';
import { handle, stored } from '../src/index.js';
import { historyRows, cleanHistory } from '../src/history.js';
import { trending } from '../src/score.js';
import { fetchStamps, backfillNew } from '../scripts/star-history.mjs';
import { fakeD1 } from './fake-d1.js';
import { fakeGithub } from './fixtures.js';

const NOW = Date.UTC(2026, 10, 16, 12), TODAY = '2026-11-16', DAY = 864e5, MIDNIGHT = Date.UTC(2026, 10, 16);
const setup = (repos, vars = {}) => {
  const env = { DB: fakeD1(), INGEST_KEY: 'k', ...vars };
  const deps = { fetch: fakeGithub(repos), now: () => NOW };
  const call = (path, init) => handle(new Request('https://ranker.flisk.si' + path, init), env, deps);
  const post = (path, body, auth = 'Bearer k') => call(path, { method: 'POST', headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) });
  return { env, deps, call, post, db: env.DB.raw };
};
// Stargazer times, oldest first: `today` of them since midnight today, `older` before it (one every 30 minutes, going back).
const stampsOf = (today, older) => [...Array.from({ length: older }, (_, i) => MIDNIGHT - (older - i) * 18e5), ...Array.from({ length: today }, (_, i) => MIDNIGHT + 1000 + i * 1000)];
const rowsOf = (db, slug) => db.query('SELECT day, stars FROM snapshots WHERE slug = ? ORDER BY day').all(slug).map((r) => [r.day, r.stars]);
const pastDays = (n) => Array.from({ length: n }, (_, i) => ({ day: new Date(MIDNIGHT - (i + 1) * DAY).toISOString().slice(0, 10), stars: 400 - i, forks: 0 }));

test('historyRows counts the stars after the end of each day from the stamps', () => {
  const stamps = [MIDNIGHT - 2 * DAY + 5, MIDNIGHT - DAY + 5, MIDNIGHT - DAY + 9, MIDNIGHT + 5, MIDNIGHT + 9, MIDNIGHT + 11];
  // 10 stars in all, 6 of them stamped; the other 4 are older than the oldest stamp, so the list is not complete.
  expect(historyRows({ stamps, stars: 10, forks: 2, today: TODAY })).toEqual([
    { day: '2026-11-14', stars: 5, forks: 2 }, // 5 stamps are after the end of the 14th
    { day: '2026-11-15', stars: 7, forks: 2 }, // 3 are after the end of the 15th
  ]);
});

test('historyRows never writes today, and gives nothing when the stamps stop at midnight today', () => {
  expect(historyRows({ stamps: [MIDNIGHT + 1, MIDNIGHT + 2], stars: 50, today: TODAY })).toEqual([]);
  const r = historyRows({ stamps: [MIDNIGHT - 1, MIDNIGHT + 1], stars: 50, today: TODAY });
  expect(r.map((x) => x.day)).toEqual(['2026-11-15']);
  expect(r[0].stars).toBe(49);
});

test('a complete list also writes the day before the first star, with 0', () => {
  expect(historyRows({ stamps: [MIDNIGHT + 1, MIDNIGHT + 2, MIDNIGHT + 3], stars: 3, complete: true, today: TODAY })).toEqual([{ day: '2026-11-15', stars: 0, forks: 0 }]);
});

test('historyRows stays inside the window and the most days one request may carry', () => {
  const stamps = Array.from({ length: 200 }, (_, i) => MIDNIGHT - i * 3 * DAY);
  expect(historyRows({ stamps, stars: 1000, today: TODAY, days: 30 })).toHaveLength(30);
  expect(historyRows({ stamps, stars: 1000, today: TODAY, days: 500 })).toHaveLength(35);
});

test('cleanHistory keeps real past days and drops the rest', () => {
  const h = cleanHistory([
    { day: '2026-11-15', stars: 5.9, forks: 1 }, { day: '2026-11-15', stars: 6 }, { day: '2026-11-16', stars: 1 }, { day: '2026-11-17', stars: 1 },
    { day: '2026-02-31', stars: 1 }, { day: 'nope', stars: 1 }, { day: '2026-11-14', stars: -1 }, { day: '2026-11-13', stars: 'x' }, { day: '2020-01-01', stars: 1 }, null,
  ], TODAY);
  expect(h).toEqual([{ day: '2026-11-15', stars: 6, forks: 0 }]);
  expect(cleanHistory('x', TODAY)).toEqual([]);
});

test('ingest writes history for past days, and a repo that gained 3,000 stars today ranks by them from the first hour', async () => {
  const t = setup({ 'acme/hot': { stars: 5000 }, 'acme/quiet': { stars: 5000 } });
  await t.post('/api/submit', { url: 'https://github.com/acme/hot' }, null);
  await t.post('/api/submit', { url: 'https://github.com/acme/quiet' }, null);
  const history = historyRows({ stamps: stampsOf(3000, 1000), stars: 5000, today: TODAY });
  const r = await t.post('/api/ingest', { rows: [{ slug: 'acme-hot', stars: 5000, forks: 0, history }] });
  expect((await r.json()).history).toEqual({ asked: 1, days: history.length, skipped: 0 });
  expect(rowsOf(t.db, 'acme-hot').at(-2)).toEqual(['2026-11-15', 2000]);
  const rank = await (await t.call('/api/trending?period=daily')).json();
  expect(rank[0].slug).toBe('acme-hot');
  expect(rank[0].gain).toBe(3000);
  expect(rank[0].rank).toBe(1);
});

test('history never rewrites a day that already has a snapshot', async () => {
  const t = setup({ 'acme/run': { stars: 100 } });
  await t.post('/api/submit', { url: 'https://github.com/acme/run' }, null);
  t.db.run('INSERT INTO snapshots VALUES (?,?,?,0)', ['acme-run', '2026-11-10', 777]);
  const history = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'].map((day, i) => ({ day, stars: 10 + i, forks: 0 }));
  await t.post('/api/ingest', { rows: [{ slug: 'acme-run', stars: 100, history }] });
  expect(rowsOf(t.db, 'acme-run').filter(([d]) => d < '2026-11-13')).toEqual([['2026-11-09', 10], ['2026-11-10', 777], ['2026-11-11', 12], ['2026-11-12', 13]]);
  // Posting other numbers for the same days changes nothing.
  await t.post('/api/ingest', { rows: [{ slug: 'acme-run', stars: 100, history: history.map((h) => ({ ...h, stars: 1 })) }] });
  expect(rowsOf(t.db, 'acme-run').filter(([d]) => d < '2026-11-13').map(([, s]) => s)).toEqual([10, 777, 12, 13]);
});

test('history replaces the baseline the first ingest wrote for yesterday, but only that', async () => {
  const t = setup({ 'acme/run': { stars: 900 } });
  await t.post('/api/submit', { url: 'https://github.com/acme/run' }, null);
  await t.post('/api/ingest', { rows: [{ slug: 'acme-run', stars: 900, forks: 0 }] }); // writes yesterday = 900, today = 900
  expect(rowsOf(t.db, 'acme-run')).toEqual([['2026-11-15', 900], ['2026-11-16', 900]]);
  await t.post('/api/ingest', { rows: [{ slug: 'acme-run', stars: 900, history: [{ day: '2026-11-14', stars: 300 }, { day: '2026-11-15', stars: 400 }] }] });
  expect(rowsOf(t.db, 'acme-run')).toEqual([['2026-11-14', 300], ['2026-11-15', 400], ['2026-11-16', 900]]);
  // With an older row present, yesterday is a measurement and stays.
  await t.post('/api/ingest', { rows: [{ slug: 'acme-run', stars: 900, history: [{ day: '2026-11-15', stars: 1 }] }] });
  expect(rowsOf(t.db, 'acme-run')[1]).toEqual(['2026-11-15', 400]);
});

test('ingest takes history for six products a request, and today is never written from it', async () => {
  const repos = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`o/r${i}`, { stars: 10 }]));
  const t = setup(repos);
  for (let i = 0; i < 8; i++) await t.post('/api/submit', { url: `https://github.com/o/r${i}` }, null);
  const history = [{ day: '2026-11-14', stars: 1 }, { day: TODAY, stars: 999999 }];
  const r = await (await t.post('/api/ingest', { rows: Array.from({ length: 8 }, (_, i) => ({ slug: `o-r${i}`, stars: 10, history })) })).json();
  expect(r.history.asked).toBe(6);
  expect(t.db.query('SELECT COUNT(*) AS n FROM snapshots WHERE day = ?').get('2026-11-14').n).toBe(6);
  expect(t.db.query('SELECT MAX(stars) AS m FROM snapshots').get().m).toBe(10);
});

test('the Worker keeps a daily budget of history rows, and needs-history says when it is spent', async () => {
  const t = setup({ 'a/one': { stars: 10 }, 'a/two': { stars: 10 } }, { HISTORY_ROWS_PER_DAY: '40' });
  await t.post('/api/submit', { url: 'https://github.com/a/one' }, null);
  await t.post('/api/submit', { url: 'https://github.com/a/two' }, null);
  const a = await (await t.post('/api/ingest', { rows: [{ slug: 'a-one', stars: 10, history: pastDays(30) }] })).json();
  expect(a.history).toEqual({ asked: 1, days: 30, skipped: 0 });
  const b = await (await t.post('/api/ingest', { rows: [{ slug: 'a-two', stars: 10, history: pastDays(30) }] })).json();
  expect(b.history).toEqual({ asked: 1, days: 0, skipped: 1 });
  expect(rowsOf(t.db, 'a-two').filter(([d]) => d < '2026-11-15')).toEqual([]); // only the usual yesterday baseline and today
  const need = await (await t.call('/api/needs-history', { headers: { authorization: 'Bearer k' } })).json();
  expect(need.repos.map((r) => r.slug)).toEqual(['a-two']); // 10 rows still fit the budget, so it still asks
  await t.post('/api/ingest', { rows: [{ slug: 'a-two', stars: 10, history: pastDays(10) }] });
  expect(await (await t.call('/api/needs-history', { headers: { authorization: 'Bearer k' } })).json()).toMatchObject({ repos: [], spent: true });
});

test('needs-history needs the key, lists only young products without older snapshots, and skips websites', async () => {
  const t = setup({ 'a/new': { stars: 10 }, 'a/old': { stars: 10 }, 'a/done': { stars: 10 } });
  const get = (auth) => t.call('/api/needs-history', { headers: auth ? { authorization: auth } : {} });
  expect((await get()).status).toBe(401);
  expect((await get('Bearer wrong')).status).toBe(401);
  for (const r of ['new', 'old', 'done']) await t.post('/api/submit', { url: `https://github.com/a/${r}` }, null);
  t.db.run('UPDATE products SET created = ? WHERE slug = ?', [NOW - 10 * DAY, 'a-old']); // listed long ago
  t.db.run('INSERT INTO snapshots VALUES (?,?,?,0)', ['a-done', '2026-11-10', 3]); // already has history
  t.db.run("INSERT INTO products (slug, repo, name, created) VALUES ('site-x-com','site/x.com','x',?)", [NOW]);
  expect((await (await get('Bearer k')).json()).repos).toEqual([{ slug: 'a-new', repo: 'a/new' }]);
  // Once its history is in, it is not asked for again.
  await t.post('/api/ingest', { rows: [{ slug: 'a-new', stars: 10, history: [{ day: '2026-11-12', stars: 1 }] }] });
  expect((await (await get('Bearer k')).json()).repos).toEqual([]);
});

test('needs-history reads products by the products_created index and no whole table', async () => {
  const t = setup({ 'a/new': { stars: 10 } });
  const seen = [], prepare = t.env.DB.prepare.bind(t.env.DB);
  t.env.DB.prepare = (sql) => { seen.push(sql); return prepare(sql); };
  await t.call('/api/needs-history', { headers: { authorization: 'Bearer k' } });
  const q = seen.find((s) => /FROM products/.test(s));
  const plan = t.db.query('EXPLAIN QUERY PLAN ' + q).all().map((r) => r.detail).join(' | ');
  expect(plan).toContain('products_created');
  expect(plan).not.toMatch(/SCAN p(?!\w)(?! USING)/);
});

test('a catalog built before the history arrived reads the older days of that product on the next rebuild', async () => {
  const t = setup({ 'acme/run': { stars: 500 } });
  await t.post('/api/submit', { url: 'https://github.com/acme/run' }, null);
  const first = await stored(t.env, TODAY, NOW);
  expect(first.snaps.filter((s) => s.slug === 'acme-run')).toHaveLength(1);
  await t.post('/api/ingest', { rows: [{ slug: 'acme-run', stars: 500, history: pastDays(20) }] });
  const later = await stored(t.env, TODAY, NOW + 20 * 60000);
  const mine = later.snaps.filter((s) => s.slug === 'acme-run');
  expect(mine).toHaveLength(21); // 20 past days and today, once each
  expect(new Set(mine.map((s) => s.day)).size).toBe(21);
  // The weekly rank now has a base 7 days back: the 9th, 400 - 6 = 394 stars.
  expect(trending(later.products, later.snaps, 'weekly', TODAY)[0].gain).toBe(500 - 394);
});

// ---- the CI script ----
// A fake GraphQL stargazer list for one repo: newest page first, like `last: 100, before: cursor`.
function fakeGraphql(stamps, stars = stamps.length, { remaining = 5000 } = {}) {
  const calls = [];
  const f = async (url, init) => {
    const v = JSON.parse(init.body).variables;
    calls.push(v);
    const end = v.c == null ? stamps.length : Number(v.c), start = Math.max(0, end - 100);
    return Response.json({ data: { rateLimit: { remaining }, repository: { stargazerCount: stars, forkCount: 4, stargazers: { pageInfo: { startCursor: String(start), hasPreviousPage: start > 0 }, edges: stamps.slice(start, end).map((s) => ({ starredAt: new Date(s).toISOString() })) } } } });
  };
  f.calls = calls;
  return f;
}
const budgetOf = (o = {}) => ({ pages: 100, until: Date.now() + 60000, floor: 0, pauseMs: 0, stop: false, ...o });
const noSleep = async () => {};

test('fetchStamps pages back from the newest star and stops once the window is covered', async () => {
  const stamps = Array.from({ length: 2000 }, (_, i) => NOW - (2000 - i) * 3600e3); // one star an hour
  const gh = fakeGraphql(stamps);
  const r = await fetchStamps('acme/run', { fetchFn: gh, token: 't', budget: budgetOf(), days: 30, now: NOW, sleep: noSleep });
  expect(r.complete).toBe(false);
  expect(r.capped).toBe(false);
  expect(gh.calls).toHaveLength(8); // 30 days is 720 stars: eight pages of 100 get past it
  expect(Math.min(...r.stamps)).toBeLessThan(NOW - 30 * DAY);
});

test('fetchStamps stops at its page cap, at the shared budget, and when GitHub says the hour is nearly spent', async () => {
  const stamps = Array.from({ length: 5000 }, (_, i) => NOW - (5000 - i) * 60e3);
  let gh = fakeGraphql(stamps);
  const r = await fetchStamps('a/b', { fetchFn: gh, token: 't', budget: budgetOf(), maxPages: 3, now: NOW, sleep: noSleep });
  expect(gh.calls).toHaveLength(3);
  expect(r.capped).toBe(true);
  gh = fakeGraphql(stamps);
  const shared = budgetOf({ pages: 2 });
  await fetchStamps('a/b', { fetchFn: gh, token: 't', budget: shared, now: NOW, sleep: noSleep });
  expect(gh.calls).toHaveLength(2);
  expect((await fetchStamps('a/c', { fetchFn: gh, token: 't', budget: shared, now: NOW, sleep: noSleep })).error).toBe('budget');
  expect(gh.calls).toHaveLength(2);
  gh = fakeGraphql(stamps, 5000, { remaining: 50 });
  const low = budgetOf({ floor: 200 });
  await fetchStamps('a/b', { fetchFn: gh, token: 't', budget: low, now: NOW, sleep: noSleep });
  expect(gh.calls).toHaveLength(1);
  expect(low.stop).toBe(true);
});

test('fetchStamps stops everything on a 403 or 429 and reports other errors', async () => {
  const b = budgetOf();
  expect((await fetchStamps('a/b', { fetchFn: async () => new Response('{}', { status: 403 }), token: 't', budget: b, now: NOW })).error).toBe('GitHub 403');
  expect(b.stop).toBe(true);
  expect((await fetchStamps('a/b', { fetchFn: async () => Response.json({ errors: [{ message: 'Could not resolve' }] }), token: 't', budget: budgetOf(), now: NOW })).error).toBe('Could not resolve');
  expect((await fetchStamps('a/b', { fetchFn: async () => { throw new Error('down'); }, token: 't', budget: budgetOf(), now: NOW })).error).toBe('network');
});

// The script against the real handler: only GitHub's GraphQL is faked.
function wire(t, gh) {
  const calls = { graphql: 0, ingest: 0, needs: 0 };
  const fetchFn = async (url, init = {}) => {
    if (String(url).startsWith('https://api.github.com/graphql')) { calls.graphql++; return gh(url, init); }
    if (String(url).includes('/api/ingest')) calls.ingest++;
    if (String(url).includes('/api/needs-history')) calls.needs++;
    return handle(new Request(url, init), t.env, t.deps);
  };
  return { fetchFn, calls };
}
const run = async (t, gh, o = {}) => {
  const w = wire(t, gh);
  const r = await backfillNew({ base: 'https://ranker.flisk.si', key: 'k', token: 't', fetchFn: w.fetchFn, log() {}, now: NOW, pauseMs: 0, sleep: noSleep, ...o });
  return { ...r, calls: w.calls };
};

test('end to end: a repo listed with 3,000 stars gained today gets its history and ranks first from the first hour', async () => {
  const t = setup({ 'rin/icm': { stars: 5000 }, 'acme/slow': { stars: 5000 } });
  await t.post('/api/submit', { url: 'https://github.com/rin/icm' }, null);
  await t.post('/api/submit', { url: 'https://github.com/acme/slow' }, null);
  const hot = fakeGraphql(stampsOf(3000, 2000), 5000), slow = fakeGraphql(stampsOf(20, 4980), 5000);
  const gh = (url, init) => (JSON.parse(init.body).variables.n === 'icm' ? hot : slow)(url, init);
  const r = await run(t, gh);
  expect(r).toMatchObject({ asked: 2, written: 2, capped: 0, failed: 0 });
  const rank = await (await t.call('/api/trending?period=daily')).json();
  expect(rank.map((x) => [x.slug, x.gain])).toEqual([['rin-icm', 3000], ['acme-slow', 20]]);
  const week = await (await t.call('/api/trending?period=weekly')).json();
  expect(week[0].slug).toBe('rin-icm');
  // The next run has nothing left to do: one call to the Worker, none to GitHub.
  const again = await run(t, gh);
  expect(again.asked).toBe(0);
  expect(again.calls.graphql).toBe(0);
});

test('a repo that gained more stars today than the page cap reaches is left alone, not guessed', async () => {
  const t = setup({ 'big/repo': { stars: 90000 } });
  await t.post('/api/submit', { url: 'https://github.com/big/repo' }, null);
  const r = await run(t, fakeGraphql(stampsOf(9000, 100), 90000), { maxPages: 5 });
  expect(r).toMatchObject({ asked: 1, written: 0, capped: 1 });
  expect(rowsOf(t.db, 'big-repo')).toEqual([[TODAY, 90000]]);
});

test('the run makes at most pageBudget GitHub calls and maxRepos asks, however many repos need history', async () => {
  const repos = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`o/r${i}`, { stars: 900 }]));
  const t = setup(repos);
  for (let i = 0; i < 12; i++) await t.post('/api/submit', { url: `https://github.com/o/r${i}` }, null);
  const r = await run(t, fakeGraphql(stampsOf(100, 800), 900), { maxRepos: 5, pageBudget: 7 });
  expect(r.asked).toBe(5);
  expect(r.calls.graphql).toBeLessThanOrEqual(7);
  expect(r.calls.ingest).toBeLessThanOrEqual(1);
});

test('without a token or key the script does nothing, and a Worker error never throws', async () => {
  const t = setup({ 'a/b': { stars: 5 } });
  expect(await run(t, fakeGraphql([]), { token: '' })).toMatchObject({ asked: 0, calls: { graphql: 0, needs: 0 } });
  expect(await run(t, fakeGraphql([]), { key: '' })).toMatchObject({ asked: 0, calls: { needs: 0 } });
  const down = await backfillNew({ base: 'http://x', key: 'k', token: 't', fetchFn: async () => { throw new Error('offline'); }, log() {}, now: NOW });
  expect(down).toEqual({ asked: 0, written: 0, capped: 0, failed: 0 });
  const denied = await backfillNew({ base: 'http://x', key: 'k', token: 't', fetchFn: async () => new Response('', { status: 401 }), log() {}, now: NOW });
  expect(denied.asked).toBe(0);
});

test('what the network sends is logged as escaped JSON or a number, never as a line of its own', async () => {
  const t = setup({ 'a/b': { stars: 5 } });
  await t.post('/api/submit', { url: 'https://github.com/a/b' }, null);
  const lines = [];
  const evil = async () => Response.json({ errors: [{ message: 'x\n::set-output name=pwn::1' }] });
  await run(t, evil, { log: (l) => lines.push(l) });
  expect(lines.length).toBeGreaterThan(0);
  for (const l of lines) { expect(l.startsWith('star history:')).toBe(true); expect(l).not.toContain('\n'); }
});
