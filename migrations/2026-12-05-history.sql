-- Run once on the live database before deploying the Worker that uses it:
--   bunx wrangler@4 d1 execute flisk-ranker --remote --file migrations/2026-12-05-history.sql
-- history = 0 marks a product whose past days still have to be backfilled from GitHub's stargazer times (scripts/history.mjs).
-- Products listed before 2026-12-05 UTC and website-only products keep their history as it is (history = 1); only repos listed
-- from that day on are backfilled. The UPDATE reads every product once.
ALTER TABLE products ADD COLUMN history INTEGER NOT NULL DEFAULT 0;
UPDATE products SET history = 1 WHERE repo LIKE 'site/%' OR created < 1796428800000;
CREATE INDEX IF NOT EXISTS products_history ON products (created) WHERE history = 0;
