// Backfill the past days of newly listed repos, so a repo that surged before Ranker found it ranks by what it really gained.
// A new product has only today's snapshot (its first hourly snapshot is also its baseline for yesterday), so its daily and weekly
// gain would count only the stars after it was found. This reads GitHub's stargazer times and posts the star count at the end of each
// of the last DAYS days to /api/ingest-history. Run by the seed-trendshift workflow after the seeders.
// GITHUB_TOKEN=... INGEST_KEY=... bun scripts/history.mjs     RANKER=http://localhost:8820 to test locally
export const DAYS = 7;
const PAGE = 100;
const DAY = 864e5;
const UA = { 'user-agent': 'flisk-ranker-history', accept: 'application/vnd.github.star+json' };

// A public repo that always exists, to tell a token that sees nothing from a repo that is gone.
const CANARY = 'https://api.github.com/repos/octocat/Hello-World';
const SAFE_REPO = /^[A-Za-z0-9][\w.-]{0,38}\/[\w.-]{1,100}$/;
// One line, no control characters, and no colon: a log line that starts with :: is a workflow command in GitHub Actions logs.
export const clean = (x) => String(x).replace(/[^\w./ ,-]/g, '?').slice(0, 160);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const midnight = (day) => Date.parse(day + 'T00:00:00Z');

class Budget extends Error {}
// A repo GitHub will not read, for good: it is marked done with no days so it is not tried again every hour.
class Permanent extends Error {}
// GitHub refuses the token for this call (403 that is neither a rate limit nor a blocked repo). It is not the repo's fault, so nothing
// is marked done: the run stops and fails, so someone sees it.
class Refused extends Error {}

// The star count at the end of each of the last `days` days (the start of the next day, UTC), newest first, stopping at the first
// day with no stars: [{day, stars}]. Counts the stars that exist today, the same stars today's snapshot counts. A binary search over
// the stargazer pages (100 per page, oldest star first) finds each boundary, so a repo with 100k stars costs about 10 reads a boundary.
// `get(url)` returns parsed JSON or throws; it is where the call budget is counted.
export async function starHistory(repo, stars, get, { today, days = DAYS } = {}) {
  const pages = Math.max(1, Math.ceil(stars / PAGE)), cache = new Map();
  const page = async (n) => {
    if (!cache.has(n)) {
      const list = await get(`https://api.github.com/repos/${repo}/stargazers?per_page=${PAGE}&page=${n}`);
      cache.set(n, (Array.isArray(list) ? list : []).map((x) => Date.parse(x.starred_at)).filter(Number.isFinite));
    }
    return cache.get(n);
  };
  // Stars before `t`, searching pages lo..hi: the first page whose last star is at or after t holds the boundary.
  const before = async (t, lo, hi) => {
    while (lo < hi) {
      const mid = (lo + hi) >> 1, s = await page(mid);
      // A short page is the end of the list (GitHub counts stars that were removed since), so nothing lies beyond it.
      if (s.length < PAGE || s[s.length - 1] >= t) hi = mid; else lo = mid + 1;
    }
    const s = await page(lo);
    return { k: (lo - 1) * PAGE + s.filter((x) => x < t).length, at: lo };
  };
  const out = [];
  let hi = pages;
  for (let i = 1; i <= days; i++) {
    const day = dayOf(midnight(today) - i * DAY);
    const { k, at } = await before(midnight(day) + DAY, 1, hi);
    out.push({ day, stars: k });
    if (k === 0) break; // the day before its first star: older days are 0 too
    hi = at; // an earlier boundary is on this page or before it
  }
  return out;
}

export async function run({
  fetchFn = fetch,
  base = process.env.RANKER || 'https://ranker.flisk.si',
  key = process.env.INGEST_KEY,
  token = process.env.GITHUB_TOKEN,
  now = Date.now(),
  maxRepos = 20,
  budget = 400, // GitHub calls per run: the workflow token allows 1000 an hour, shared with the other jobs
  log = console.log,
} = {}) {
  if (!key) throw new Error('INGEST_KEY is required');
  const mine = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const todo = await fetchFn(`${base}/api/history-todo?limit=${maxRepos}`, { headers: mine });
  if (!todo.ok) throw new Error(`history-todo answered ${todo.status}`);
  // Only well-formed names go on: they are put into URLs and logs.
  const list = await todo.json();
  const repos = (Array.isArray(list) ? list : []).filter((x) => x && typeof x.slug === 'string' && SAFE_REPO.test(x.repo));
  const today = dayOf(now);
  let used = 0;
  const get = async (url) => {
    if (used >= budget) throw new Budget();
    used++;
    const r = await fetchFn(url, { headers: { ...UA, ...(token ? { authorization: `Bearer ${token}` } : {}) } }).catch(() => null);
    if (!r) throw new Error('GitHub did not answer');
    if ([404, 410, 422, 451].includes(r.status)) throw new Permanent(`GitHub answered ${r.status}`);
    const msg = r.status === 403 || r.status === 429 ? clean((await r.json().catch(() => null))?.message ?? '') : '';
    // Rate limited: stop and let the next run go on.
    if (r.status === 429 || (r.status === 403 && (r.headers.get('x-ratelimit-remaining') === '0' || r.headers.get('retry-after') || /rate limit|abuse|secondary/i.test(msg)))) throw new Budget();
    // A repo GitHub blocks (DMCA, terms) is that repo's own, for good. Any other 403 is about the token, not the repo.
    if (r.status === 403 && /blocked|dmca|legal|disabled|unavailable/i.test(msg)) throw new Permanent(`GitHub answered 403 (${msg})`);
    if (r.status === 403) throw new Refused(msg || 'forbidden');
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  };
  const rows = [], failed = [];
  let stopped = '', refused = '';
  let total = 0;
  for (const { slug, repo } of repos) {
    total++;
    try {
      const info = await get(`https://api.github.com/repos/${repo}`).catch(async (e) => {
        // A 404 on a repo can be the repo (deleted, moved) or the token (one that cannot see public repos answers 404 too). Ask for a repo
        // that always exists: if that is refused, the token is the problem, so nothing is marked done.
        if (e instanceof Permanent && /404/.test(e.message)) await get(CANARY).catch((c) => { throw c instanceof Permanent ? new Refused('the token cannot read a public repository') : c; });
        throw e;
      });
      const stars = Math.trunc(Number(info.stargazers_count)) || 0, forks = Math.trunc(Number(info.forks_count)) || 0;
      if (stars === 0) throw new Permanent('no stars');
      const h = await starHistory(repo, stars, get, { today });
      rows.push({ slug, days: h.map((x) => ({ ...x, forks })) });
    } catch (e) {
      if (e instanceof Refused) { refused = e.message; stopped = 'GitHub refused the token'; break; }
      if (e instanceof Budget) { stopped = used >= budget ? 'call budget spent' : 'GitHub rate limit'; break; }
      if (e instanceof Permanent) { rows.push({ slug, days: [] }); log(`${clean(repo)}: ${clean(e.message)}, marked done without history`); } // 422 is GitHub's page limit on a very large repo
      else { failed.push(repo); log(`${clean(repo)}: ${clean(e.message)}, will retry`); }
    }
  }
  let saved = 0;
  for (let i = 0; i < rows.length; i += 10) {
    const res = await fetchFn(`${base}/api/ingest-history`, { method: 'POST', headers: mine, body: JSON.stringify({ rows: rows.slice(i, i + 10) }) });
    if (!res.ok) throw new Error(`ingest-history answered ${res.status}: ${(await res.text()).slice(0, 120)}`);
    saved += Math.trunc(Number((await res.json()).saved)) || 0;
  }
  // Counters of our own, not values from a response, so nothing a server sent reaches the log.
  log(`${total} repos to backfill, ${saved} saved, ${failed.length} will retry, ${used} GitHub calls${stopped ? `, stopped: ${stopped}` : ''}`);
  if (refused) {
    throw new Error(`GitHub refused the token (${refused}). The Actions token reads only its own repository's stargazers, and a token that cannot see public repos is no use either: set the STARGAZERS_TOKEN secret to a token that can read public repos.`);
  }
  return { todo: total, saved, retry: failed.length, calls: used, stopped };
}

if (import.meta.main) await run();
