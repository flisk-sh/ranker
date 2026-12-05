// Give repos that were listed late their star history, so "daily" is right from the first hour.
// Asks /api/needs-history which listed repos (last 3 days) have no snapshot older than yesterday, reads their stargazer
// timestamps from GitHub's GraphQL API (works for repos we do not own) and posts one snapshot per past day to /api/ingest.
// Run by CI after the seeders and before the hourly snapshot. It never throws: a failure only means the next hour tries again.
// Env: GH_TOKEN, INGEST_KEY, RANKER (default https://ranker.flisk.si); optional HISTORY_MAX_REPOS, HISTORY_MAX_PAGES, HISTORY_PAGE_BUDGET, HISTORY_SECONDS.
//
// Free-plan limits this stays inside (see README "Limits"):
//  - GitHub API: serial requests only, a pause between them, at most `pageBudget` GraphQL calls (1 point each) per run, and it
//    stops when GitHub reports fewer than `floor` points left of the token's hour. No scraping, only the documented GraphQL API.
//  - CI minutes: a wall-clock limit (`seconds`) for the whole run; the step adds no workflow and no schedule.
//  - Cloudflare Worker: no outside calls from the Worker; at most 6 repos per /api/ingest request, and the Worker keeps its own daily budget.
import { slugOf } from '../src/github.js';
import { historyRows } from '../src/history.js';
import { dayOf } from '../src/score.js';

const QUERY = 'query($o:String!,$n:String!,$c:String){rateLimit{remaining} repository(owner:$o,name:$n){stargazerCount forkCount stargazers(last:100,before:$c,orderBy:{field:STARRED_AT,direction:ASC}){pageInfo{startCursor hasPreviousPage} edges{starredAt}}}}';

// One repo's newest stargazer timestamps, 100 a page, walking back until the window is covered, the history ends or a budget runs out.
// budget is shared by all repos of a run: { pages, until (ms), floor, pauseMs, stop }. Returns { stars, forks, stamps, complete, capped } or { error }.
export async function fetchStamps(repo, { fetchFn = fetch, token, budget, days = 30, maxPages = 40, now = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const [o, n] = repo.split('/'), windowStart = Date.parse(dayOf(now - days * 864e5) + 'T00:00:00Z');
  const stamps = []; let cursor = null, stars = 0, forks = 0, complete = false, pages = 0;
  while (pages < maxPages) {
    if (budget.stop || budget.pages <= 0 || Date.now() >= budget.until) return { error: 'budget', stars, forks, stamps, complete, capped: true };
    if (pages) await sleep(budget.pauseMs);
    budget.pages--; pages++;
    const res = await fetchFn('https://api.github.com/graphql', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'user-agent': 'flisk-ranker-history', 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables: { o, n, c: cursor } }) }).catch(() => null);
    if (!res) return { error: 'network' };
    if (res.status === 403 || res.status === 429) { budget.stop = true; return { error: `GitHub ${res.status}` }; }
    const j = await res.json().catch(() => null), r = j?.data?.repository;
    if (!res.ok || !r) return { error: j?.errors?.[0]?.message || `GitHub ${res.status}` };
    if (j.data.rateLimit?.remaining < budget.floor) budget.stop = true;
    stars = r.stargazerCount; forks = r.forkCount;
    stamps.push(...r.stargazers.edges.map((e) => Date.parse(e.starredAt)).filter(Number.isFinite));
    cursor = r.stargazers.pageInfo.startCursor;
    complete = !r.stargazers.pageInfo.hasPreviousPage;
    if (complete || !stamps.length || stamps.reduce((a, b) => (b < a ? b : a), Infinity) < windowStart) break;
  }
  return { stars, forks, stamps, complete, capped: !complete && !(stamps.length && Math.min(...stamps) < windowStart) };
}

// Anything that came from the network is logged as a number or as escaped JSON, so a crafted name or error message cannot
// start a line of its own in the CI log (a line beginning with `::` is a workflow command there).
const num = (n) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0);
const text = (s) => JSON.stringify(String(s ?? '').slice(0, 200));

export async function backfillNew({ base = process.env.RANKER || 'https://ranker.flisk.si', key = process.env.INGEST_KEY, token = process.env.GH_TOKEN, fetchFn = fetch, log = console.log, now = Date.now(), days = 30,
  maxRepos = Number(process.env.HISTORY_MAX_REPOS || 8), maxPages = Number(process.env.HISTORY_MAX_PAGES || 40), pageBudget = Number(process.env.HISTORY_PAGE_BUDGET || 120), seconds = Number(process.env.HISTORY_SECONDS || 90),
  floor = 200, pauseMs = 250, sleep } = {}) {
  const out = { asked: 0, written: 0, capped: 0, failed: 0 };
  if (!key || !token) { log('star history: GH_TOKEN and INGEST_KEY are needed, skipped'); return out; }
  try {
    const auth = { authorization: `Bearer ${key}` };
    const need = await fetchFn(`${base}/api/needs-history?limit=${maxRepos}`, { headers: auth }).catch(() => null);
    if (!need?.ok) { log(`star history: needs-history answered ${num(need?.status)}`); return out; }
    const { repos = [], spent } = await need.json().catch(() => ({}));
    if (spent) log('star history: the Worker spent its daily history budget');
    out.asked = repos.length;
    const budget = { pages: pageBudget, until: Date.now() + seconds * 1000, floor, pauseMs, stop: false }, rows = [];
    for (const { slug, repo } of repos) {
      if (slug !== slugOf(repo)) continue;
      const h = await fetchStamps(repo, { fetchFn, token, budget, days, maxPages, now, sleep });
      const history = h.stamps?.length ? historyRows({ stamps: h.stamps, stars: h.stars, forks: h.forks, complete: h.complete, today: dayOf(now), days }) : [];
      if (history.length) rows.push({ slug, stars: h.stars, forks: h.forks, history });
      else { out[h.error && h.error !== 'budget' ? 'failed' : 'capped']++; log(`star history: ${text(repo)} no history written, ${text(h.error || 'more stars today than the page cap reaches')}`); }
      if (budget.stop) break;
    }
    for (let i = 0; i < rows.length; i += 6) {
      const res = await fetchFn(`${base}/api/ingest`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ rows: rows.slice(i, i + 6) }) }).catch(() => null);
      if (res?.ok) out.written += rows.slice(i, i + 6).length;
      else { out.failed += rows.slice(i, i + 6).length; log(`star history: ingest answered ${num(res?.status)}`); break; }
    }
    log(`star history: ${JSON.stringify({ asked: num(out.asked), written: num(out.written), notReached: num(out.capped), failed: num(out.failed), callsLeft: num(budget.pages), callBudget: num(pageBudget) })}`);
  } catch (e) { log(`star history: failed ${text(e?.message || e)}`); }
  return out;
}

if (import.meta.main) await backfillNew();
