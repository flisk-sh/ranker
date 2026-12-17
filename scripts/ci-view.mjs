// Run by CI after the snapshot: read the tables through the Worker, build the view here (no CPU limit) and post it back.
// Past days are kept in a cached file, so an hourly run reads only the last three days. All days are read again weekly.
// Env: INGEST_KEY, RANKER (default https://ranker.flisk.si), VIEW_CACHE (default .view-cache.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { buildView } from '../src/view.js';
import { dayOf } from '../src/score.js';

const base = process.env.RANKER || 'https://ranker.flisk.si', key = process.env.INGEST_KEY, file = process.env.VIEW_CACHE || '.view-cache.json';
if (!key) { console.error('INGEST_KEY is required'); process.exit(1); }
const call = async (path, init = {}) => {
  const r = await fetch(base + path, { ...init, headers: { authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`${path} answered ${r.status}`);
  return r.json();
};

const now = Date.now(), today = dayOf(now), ago = (n) => dayOf(now - n * 864e5);
let old = null;
try { old = JSON.parse(readFileSync(file, 'utf8')); } catch {}
const keep = !!old && old.base > ago(7);
const snaps = keep ? old.snaps.filter((s) => s.day >= ago(400) && s.day < ago(2)) : [];
for (let n = keep ? 2 : 400; n >= 0; n--) snaps.push(...await call(`/api/export?table=snapshots&day=${ago(n)}`));
writeFileSync(file, JSON.stringify({ base: keep ? old.base : today, snaps }));

const products = await call('/api/export?table=products');
const mentions = await call('/api/export?table=mentions');
if (!products.length || !snaps.length) throw new Error('nothing to build from');
const view = buildView({ products, snaps, mentions }, today);
// core goes last: pages switch to the view once it is there.
for (const name of ['won', 'extra', 'core']) await call(`/api/view?name=${name}`, { method: 'POST', body: JSON.stringify(view[name]) });
// After core, and allowed to fail: a Worker older than this script refuses the name, and the rest must still be saved.
await call('/api/view?name=rivals', { method: 'POST', body: JSON.stringify(view.rivals) }).catch((e) => console.log(`competitors not saved: ${e.message}`));
console.log('view saved');
