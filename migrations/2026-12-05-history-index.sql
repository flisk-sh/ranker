-- Run once on the live database. The Worker works without it, but /api/needs-history then reads every product each hour.
--   bunx wrangler@4 d1 execute flisk-ranker --remote --file migrations/2026-12-05-history-index.sql
-- Builds the index over the products (about 1 row read and 1 written per product, once).
CREATE INDEX IF NOT EXISTS products_created ON products (created);
