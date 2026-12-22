// Pull the repos Trendshift lists and submit each one to Flisk Ranker.
// bun scripts/trendshift.mjs            (submits to https://ranker.flisk.si)
// RANKER=http://localhost:8820 bun scripts/trendshift.mjs

import { listed } from './listed.mjs';

// The pages to read, most urgent first (a daily-trending repo is submitted before a yearly one when the day's submit cap runs out).
// A page that does not answer is skipped. '/' is the daily list and must always yield repos (see MIN_DAILY).
export const PAGES = ['/', '/live-mentions', '/weekly', '/monthly', '/yearly', '/github-trending-repositories'];
// Fewer repos than this on the daily page means Trendshift changed its markup, not that nothing is trending: fail loudly.
export const MIN_DAILY = 10;

const NAME = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\s*\/\s*([A-Za-z0-9_.-]{1,100})$/;

// Trendshift lists a repo as <a href="/repositories/<id>">owner/repo</a>. It has no github.com link per row: the only
// github.com links on its pages are sponsor ads and the footer, which are not trending repos and must not be seeded.
export function parseRepos(html) {
  const seen = new Set(), out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*?\bhref=["'](?:https?:\/\/(?:www\.)?trendshift\.io)?\/repositories\/\d+[^"']*["'][^>]*>([^]*?)<\/a>/gi)) {
    const text = m[1].split(/<[^>]*>/).join('').trim(); // text between the tags; NAME only admits owner/repo characters, so anything left over from broken markup is rejected, and no entity is decoded (it could rebuild a tag)
    const n = NAME.exec(text);
    if (!n) continue;
    const repo = `${n[1]}/${n[2]}`.replace(/\.git$/, '');
    if (!seen.has(repo.toLowerCase())) { seen.add(repo.toLowerCase()); out.push(repo); }
  }
  return out;
}

export async function run({ fetchFn = fetch, base = process.env.RANKER || 'https://ranker.flisk.si', log = console.log } = {}) {
  const repos = new Map();
  let daily = 0;
  for (const page of PAGES) {
    const res = await fetchFn(`https://trendshift.io${page}`, { headers: { 'user-agent': 'flisk-ranker' } }).catch(() => null);
    if (!res?.ok) { log(`${page}: Trendshift answered ${res?.status ?? 'nothing'}`); continue; }
    const found = parseRepos(await res.text());
    if (page === '/') daily = found.length;
    log(`${page}: ${found.length} repos`);
    for (const repo of found) if (!repos.has(repo.toLowerCase())) repos.set(repo.toLowerCase(), repo);
  }
  if (!repos.size) throw new Error('Trendshift returned no repos');
  const known = await listed(fetchFn, base);
  let added = 0, failed = 0;
  for (const [key, repo] of repos) {
    if (known.has(key)) { added++; continue; }
    const res = await fetchFn(`${base}/api/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: `https://github.com/${repo}` }) });
    if (res.ok) added++;
    else { failed++; log(`${repo}: ${res.status} ${(await res.text()).slice(0, 120)}`); if (res.status === 429) break; }
  }
  log(`${repos.size} repos seen, ${added} submitted or already listed, ${failed} failed`);
  // After the submits, so a broken daily page still seeds the others, but the job goes red and someone looks.
  if (daily < MIN_DAILY) throw new Error(`Trendshift daily page gave ${daily} repos, wanted at least ${MIN_DAILY}: its markup probably changed`);
  return { seen: repos.size, added, failed };
}

if (import.meta.main) await run();
