# Flisk Ranker

Products ranked by stars gained on GitHub, each with a live README badge.

- Submit with one GitHub link. Name, description, license and stars are imported.
- Open any GitHub repo at `ranker.flisk.si/<address>`: `/owner/repo`, `/github.com/owner/repo` or `/https://github.com/owner/repo` (also `www.`, `http://`, `.git`, a trailing slash or extra path) goes to its page, or to the submit form with the link filled in when it is not listed yet.
- Rank = stars gained over today, this week, this month or this year, counted the same way for everyone.
- A product page lists up to four alternatives, and its Compare button puts the first three beside it. They are worked out from each repo's name, description and topics ([`src/rivals.js`](src/rivals.js)), by the hourly view job. To name a competitor outright, add the topic `<name>-alternative` to your repo, or write "alternative to <name>" in its description, before you submit it.
- Every product gets an animated SVG badge: 250x55 (default) or 20 px high (`?size=small`).
- The badge look is one of 625: the body (25, from total stars) times the navy rank (25, from rank position).
- A product is "verified" when its README contains the badge.

## Languages

English is the default. French lives under `/fr/` and Simplified Chinese under `/zh/` (the home page and `/submit` in each); every language of a page links to the others with `hreflang` (and `x-default` points to English). Strings live in `src/i18n.js`; a missing key falls back to English. Other pages, the product rows and the live search messages are English for now. To add a language, add it to `LANG_LIST` and its strings to `STRINGS`; the routes, picker and `hreflang` links follow. Any other `/fr/<x>` or `/zh/<x>` path is still a GitHub `owner/repo` path.

## Badge

```md
[![Flisk Ranker](https://ranker.flisk.si/badge/<slug>.svg)](https://ranker.flisk.si/p/<slug>)
```

Options: `?period=daily|weekly|monthly|yearly` (case-insensitive, default: `daily`; the badge falls back to `daily` for any other value), `?size=small`, `?scope=language` (rank among products in the same language, "#1 in Starlark today").

## Logos and seeding

Each product shows its GitHub owner's avatar (letter tile if it fails to load). The `seed-trendshift` workflow runs hourly and submits every repo listed on trendshift.io: daily, live mentions, weekly, monthly, yearly and GitHub trending (`bun scripts/trendshift.mjs`); repos already listed are skipped. Sponsor ads are not repos and are never submitted. The job fails when the daily page yields fewer than 10 repos, which means Trendshift changed its markup. It also runs `scripts/languages.mjs`, which adds the top repos in unusual languages (Starlark, Lobster, Zig, Gleam, ...) plus `aaif-goose/goose`, one slice of the language list per hour.

## Star history of new repos

A listed repo has one snapshot a day from the day it is found, so without more its first days would count only the stars after it was found, not the ones that made it trend. `scripts/history.mjs` (the last step of `seed-trendshift`) fixes that: for each repo with `products.history = 0` (newest first, at most 20 and 400 GitHub calls a run) it reads GitHub's stargazer times, finds the star count at the end of each of the last 7 days with a binary search over the stargazer pages (about 10 reads a boundary even for a very large repo), and posts them to `POST /api/ingest-history`. That endpoint takes only past days (never today), only for a product still at `history = 0`, replaces the fake baseline the first hourly snapshot wrote, marks the product done and rebuilds the catalog from all days (a normal rebuild rereads only the last three). A repo GitHub will not read (404, blocked, or a very large repo hitting its page limit) is marked done with no days, so it is not retried every hour; a rate limit stops the run and the next one goes on. `GET /api/history-todo?limit=` lists what is waiting. Both endpoints need `INGEST_KEY`. The Actions workflow token reads only its own repository's stargazers (403 for any other repo), so the step uses the `STARGAZERS_TOKEN` secret when it is set: a token that can read public repositories (a fine-grained token with no permissions is enough). A 403 that is not a rate limit or a blocked repo stops the run, marks nothing done and fails the job.

## Develop

```bash
bun test
bun scripts/dev.mjs   # http://localhost:8820, sample data, fake GitHub
```

## Deploy

Cloudflare Worker with D1. Every push to `main` deploys it, after `bun test` passes ([`deploy.yml`](.github/workflows/deploy.yml)). Its token comes from [flisk-sh/secrets](https://github.com/flisk-sh/secrets/blob/main/AGENTS.md); nobody pastes it by hand.

Migrations are not automatic. Each file in `migrations/` runs once on an existing database, before the deploy that uses it (`2026-12-05-history.sql` adds `products.history`; repos listed before 2026-12-05 UTC keep the history they have):

```bash
bunx wrangler@4 d1 execute flisk-ranker --remote --file migrations/<file>.sql
```

Then add the file name to [`migrations/applied.txt`](migrations/applied.txt), in the same pull request as the migration. While a migration is missing from that list, the deploy run fails and the old version stays live. The list is not checked against the database, so add a name only after the command succeeds.

For a new setup, create the database, put its id in `wrangler.toml` and apply `schema.sql` before the first deploy.

The hourly cron snapshots at most 40 products per run (Workers Free allows 50 outside calls).
To stay inside the free plan's 5M D1 rows a day, the catalog (products, 3 months of daily snapshots, mentions) is built at most once per 45 minutes and served from the isolate memo and the colo's Cache API in between, so page views and badges cost 0 D1 reads; a submit drops both caches. Product and compare pages read only the `facts` rows for the products they show.
Set `GITHUB_TOKEN` as a secret for a higher GitHub rate limit.

## Routes

`/`, `/p/:slug`, `/submit`, `/badges`, `POST /api/submit`, `POST /api/verify/:slug`, `/api/trending?period=daily|weekly|monthly|yearly`, `/badge/:slug.svg`, `/health`, `/llms.txt`, `/api/repos` (every tracked repo as `{slug, repo}`, open to any origin so Cilytics can suggest repos to scan).

The home page renders the first 50 ranked products. The next-page link loads ranks 51–100 and works without JavaScript. Filters and search still query the whole catalog.

`/?skills=1` narrows the home list to skill repos: a repo whose name has a `skill`/`skills` word (`anthropics/skills`, `addyosmani/agent-skills`) or whose GitHub topics include `skills`, `agent-skills`, `claude-skills`, `claude-code-skills`, `ai-skills` or `antigravity-skills`. `/api/search` honours the same filter as `k=1`.

`GET /api/v1/stars?repo=<GitHub repo URL>` answers `{"stars": <whole number>}`, the latest snapshot of a tracked GitHub repo, `404 {"error"}` when Ranker does not track it (website-only products never match), and `400 {"error"}` when `repo` is not a GitHub repo URL. Open to any origin, cached five minutes; Voto reads it once per launch day.

`GET /api/v1/seed?limit=<1-50, default 20>&cursor=<c>` answers `{"items":[{"name","tagline","website_url","logo_url","category"}],"next_cursor":<string or null>}`: the website-only products (`site/<host>`), ordered by slug. Pass `next_cursor` back as `cursor` for the next page; it is `null` on the last page. `tagline` and `category` (the first topic) are `null` when Ranker has none, and `logo_url` is always `null` (Ranker stores no logo). A bad `limit` or `cursor` is `400 {"error"}`. Open to any origin, cached five minutes; Voto imports these as unclaimed listings.
`GET /api/trending` uses `daily` when `period` (or the legacy `type`) is missing, answers `400 {"error":"period must be daily, weekly, monthly or yearly"}` for an unknown value, and repeats the `period` it ranked by on every row.
