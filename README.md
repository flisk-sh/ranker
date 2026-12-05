# Flisk Ranker

Products ranked by stars gained on GitHub, each with a live README badge.

- Submit with one GitHub link. Name, description, license and stars are imported.
- Open any GitHub repo at `ranker.flisk.si/<address>`: `/owner/repo`, `/github.com/owner/repo` or `/https://github.com/owner/repo` (also `www.`, `http://`, `.git`, a trailing slash or extra path) goes to its page, or to the submit form with the link filled in when it is not listed yet.
- Rank = stars gained over today, this week, this month or this year, counted the same way for everyone.
- Every product gets an animated SVG badge: 250x55 (default) or 20 px high (`?size=small`).
- The badge look is one of 625: the body (25, from total stars) times the navy rank (25, from rank position).
- A product is "verified" when its README contains the badge.

## Languages

English is the default. French lives under `/fr/` (`/fr/` and `/fr/submit`); every language of a page links to the others with `hreflang` (and `x-default` points to English). Strings live in `src/i18n.js`; a missing key falls back to English. Other pages, the product rows and the live search messages are English for now. Any other `/fr/<x>` path is still a GitHub `owner/repo` path.

## Badge

```md
[![Flisk Ranker](https://ranker.flisk.si/badge/<slug>.svg)](https://ranker.flisk.si/p/<slug>)
```

Options: `?period=daily|weekly|monthly|yearly` (case-insensitive, default: `daily`; the badge falls back to `daily` for any other value), `?size=small`, `?scope=language` (rank among products in the same language, "#1 in Starlark today").

## Logos and seeding

Each product shows its GitHub owner's avatar (letter tile if it fails to load). The `seed-trendshift` workflow runs hourly and submits every repo listed on trendshift.io: daily, live mentions, weekly, monthly, yearly and GitHub trending (`bun scripts/trendshift.mjs`); repos already listed are skipped. Sponsor ads are not repos and are never submitted. The job fails when the daily page yields fewer than 10 repos, which means Trendshift changed its markup. It also runs `scripts/languages.mjs`, which adds the top repos in unusual languages (Starlark, Lobster, Zig, Gleam, ...) plus `aaif-goose/goose`, one slice of the language list per hour.

## Star history of new repos

A listed repo has one snapshot a day from the day it is found, so without more its first days would count only the stars after it was found, not the ones that made it trend. `scripts/history.mjs` (the last step of `seed-trendshift`) fixes that: for each repo with `products.history = 0` (newest first, at most 20 and 400 GitHub calls a run) it reads GitHub's stargazer times, finds the star count at the end of each of the last 7 days with a binary search over the stargazer pages (about 10 reads a boundary even for a very large repo), and posts them to `POST /api/ingest-history`. That endpoint takes only past days (never today), only for a product still at `history = 0`, replaces the fake baseline the first hourly snapshot wrote, marks the product done and rebuilds the catalog from all days (a normal rebuild rereads only the last three). A repo GitHub will not read (404, blocked, or a very large repo hitting its page limit) is marked done with no days, so it is not retried every hour; a rate limit stops the run and the next one goes on. `GET /api/history-todo?limit=` lists what is waiting. Both endpoints need `INGEST_KEY`.

## Star history for new listings

A repo is often listed after it has already gained stars (trendshift shows it today, Ranker finds it an hour later), and with one snapshot it would rank by the stars gained after discovery only. So `scripts/star-history.mjs` runs in CI, right after the seeders (`seed-trendshift`) and right before the hourly snapshot (`snapshot`), for every repo listed in the last 3 days that has no snapshot older than yesterday (`GET /api/needs-history`, key required). It reads GitHub's stargazer timestamps through the GraphQL API (works for repos we do not own), turns them into the star count at the end of each past day (30 days at most) and posts them to `POST /api/ingest` as `history` on a row. Days that already have a snapshot are never rewritten; the one exception is yesterday's row of a product with nothing older, which is only the baseline `/api/ingest` wrote from the first snapshot. When a repo has gained more stars today than the page cap reaches, nothing is written (no guesses) and the next hour tries again until it is 3 days old.

### Limits it stays inside

- **GitHub API:** official GraphQL API only, one request at a time with a 250 ms pause, 1 point per call. At most 120 calls and 8 repos per run (`HISTORY_PAGE_BUDGET`, `HISTORY_MAX_REPOS`), 40 pages (4,000 stars) per repo (`HISTORY_MAX_PAGES`), so two runs an hour use at most 240 of the Actions token's 1,000 points an hour, and the run stops when GitHub reports fewer than 200 left or answers 403/429.
- **CI minutes:** no new workflow or schedule, one step in each of the two hourly workflows, a 90 second wall-clock limit (`HISTORY_SECONDS`) and `timeout-minutes: 4`. This repo is public, so GitHub-hosted runners are free; if it ever goes private, the step adds at most 90 seconds to each of the 48 hourly runs a day, and only one request to the Worker when no new repo needs history.
- **Cloudflare Workers Free:** the Worker makes no outside calls for this (50 a run). A request carries history for 6 repos and 35 days each, written in D1 batches of 90. The Worker also keeps its own budget of 2,000 history rows a day (`HISTORY_ROWS_PER_DAY`, about 6k of the 100k free D1 writes); `needs-history` answers `spent` once it is used up. `needs-history` reads by the `products_created` index (run `migrations/2026-12-05-history-index.sql` once), and the catalog rebuild reads the older rows of only the products whose history arrived since the last build.
- **Terms:** GitHub's API terms ask for authenticated, rate-limit-respecting use and no excessive bulk automation, which is what the budgets above are for. The script never scrapes github.com and sends a descriptive `user-agent`. It does not change how trendshift.io is read.

## Develop

```bash
bun test
bun scripts/dev.mjs   # http://localhost:8820, sample data, fake GitHub
```

## Deploy

Cloudflare Worker with D1. Create the database, put its id in `wrangler.toml`, apply `schema.sql`, then `bunx wrangler@4 deploy`. An existing database also needs each file in `migrations/` once, before the deploy that uses it (`2026-12-05-history.sql` adds `products.history`; repos listed before 2026-12-05 UTC keep the history they have).
The hourly cron snapshots at most 40 products per run (Workers Free allows 50 outside calls).
To stay inside the free plan's 5M D1 rows a day, the catalog (products, 3 months of daily snapshots, mentions) is built at most once per 45 minutes and served from the isolate memo and the colo's Cache API in between, so page views and badges cost 0 D1 reads; a submit drops both caches. Product and compare pages read only the `facts` rows for the products they show.
Set `GITHUB_TOKEN` as a secret for a higher GitHub rate limit.

## Routes

`/`, `/p/:slug`, `/submit`, `/badges`, `POST /api/submit`, `POST /api/verify/:slug`, `/api/trending?period=daily|weekly|monthly|yearly`, `/badge/:slug.svg`, `/health`, `/llms.txt`, `/api/repos` (every tracked repo as `{slug, repo}`, open to any origin so Cilytics can suggest repos to scan).

`/?skills=1` narrows the home list to skill repos: a repo whose name has a `skill`/`skills` word (`anthropics/skills`, `addyosmani/agent-skills`) or whose GitHub topics include `skills`, `agent-skills`, `claude-skills`, `claude-code-skills`, `ai-skills` or `antigravity-skills`. `/api/search` honours the same filter as `k=1`.

`GET /api/needs-history?limit=<1-20, default 8>` (`Authorization: Bearer <INGEST_KEY>`) answers `{"repos":[{slug,repo}],"day"}`, the repos listed in the last 3 days that still need star history, or `{"repos":[],"spent":true}` once the day's history budget is used. `POST /api/ingest` rows may carry `history: [{day,stars,forks}]` (past days only, 35 at most, 6 rows a request).

`GET /api/v1/stars?repo=<GitHub repo URL>` answers `{"stars": <whole number>}`, the latest snapshot of a tracked GitHub repo, `404 {"error"}` when Ranker does not track it (website-only products never match), and `400 {"error"}` when `repo` is not a GitHub repo URL. Open to any origin, cached five minutes; Voto reads it once per launch day.

`GET /api/v1/seed?limit=<1-50, default 20>&cursor=<c>` answers `{"items":[{"name","tagline","website_url","logo_url","category"}],"next_cursor":<string or null>}`: the website-only products (`site/<host>`), ordered by slug. Pass `next_cursor` back as `cursor` for the next page; it is `null` on the last page. `tagline` and `category` (the first topic) are `null` when Ranker has none, and `logo_url` is always `null` (Ranker stores no logo). A bad `limit` or `cursor` is `400 {"error"}`. Open to any origin, cached five minutes; Voto imports these as unclaimed listings.
`GET /api/trending` uses `daily` when `period` (or the legacy `type`) is missing, answers `400 {"error":"period must be daily, weekly, monthly or yearly"}` for an unknown value, and repeats the `period` it ranked by on every row.
