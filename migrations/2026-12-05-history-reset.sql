-- One-off, run once on the live database after the fix that stops marking repos done on a 403:
--   bunx wrangler@4 d1 execute flisk-ranker --remote --file migrations/2026-12-05-history-reset.sql
-- The first backfill run (2026-12-05) got a 403 on the stargazer list for every repo with stars and marked them done with no history.
-- This opens them again: repos listed from 2026-12-05 UTC on that still have no snapshot older than the baseline day written on listing.
-- A repo with no stars is opened too and is marked done again by the next run. Reads every product once.
UPDATE products SET history = 0
  WHERE history = 1 AND repo NOT LIKE 'site/%' AND created >= 1796428800000
    AND NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.slug = products.slug AND s.day < '2026-12-04');
