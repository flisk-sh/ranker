import { test, expect } from 'bun:test';
import { handle } from '../src/index.js';
import { buildView } from '../src/view.js';
import { fakeD1 } from './fake-d1.js';

const NOW = Date.UTC(2026, 10, 16, 12), TODAY = '2026-11-16';

function seed() {
  const db = fakeD1();
  for (let i = 0; i < 15; i++) {
    db.raw.run('INSERT INTO products (slug, repo, name, language, created) VALUES (?,?,?,?,1)', [`p${i}`, `o/p${i}`, `p${i}`, 'Go']);
    db.raw.run('INSERT INTO facts (slug, json, at) VALUES (?,?,1)', [`p${i}`, '{}']);
    for (let k = 0; k < 40; k++) db.raw.run('INSERT INTO snapshots (slug, day, stars) VALUES (?,?,?)', [`p${i}`, new Date(NOW - k * 864e5).toISOString().slice(0, 10), 1000 - k * (i + 1)]);
  }
  db.raw.run('INSERT INTO mentions (url, slug, source, text, author, at) VALUES (?,?,?,?,?,?)', ['https://x/1', 'p3', 'hn', 'hello p3', 'a', NOW - 1000]);
  return db;
}
const env = (db) => ({ DB: db, INGEST_KEY: 'test-key' });
const deps = { now: () => NOW };
const call = (e, path, init) => handle(new Request('https://ranker.flisk.si' + path, init), e, deps);
const auth = { authorization: 'Bearer test-key' };
const PAGES = ['/', '/o/p3', '/compare?p=p3,p4', '/api/trending?period=weekly', '/api/lookup?q=p3', '/badge/p4.svg', '/api/search?q=p1', '/live', '/badges', '/api/repos'];

async function publish(db) {
  const e = env(db), get = async (q) => (await call(e, '/api/export?' + q, { headers: auth })).json();
  const snaps = [];
  for (let k = 40; k >= 0; k--) snaps.push(...await get('table=snapshots&day=' + new Date(NOW - k * 864e5).toISOString().slice(0, 10)));
  const view = buildView({ products: await get('table=products'), snaps, mentions: await get('table=mentions') }, TODAY);
  for (const name of ['won', 'extra', 'core', 'rivals']) expect((await call(e, '/api/view?name=' + name, { method: 'POST', headers: auth, body: JSON.stringify(view[name]) })).status).toBe(200);
}

test('pages from the view are the same as pages from the catalog, without reading it', async () => {
  const a = seed(), b = seed();
  await publish(b);
  const prepare = b.prepare;
  b.prepare = (sql) => { if (/FROM catalog|FROM snapshots WHERE day >=/.test(sql)) throw new Error('catalog read'); return prepare(sql); };
  for (const path of PAGES) {
    const want = await (await call(env(a), path)).text(), got = await (await call(env(b), path)).text();
    expect([path, got]).toEqual([path, want]);
  }
});

test('a view is used for 36 hours and not longer', async () => {
  const db = seed();
  await publish(db);
  db.raw.run('UPDATE views SET at = ?', [NOW - 35 * 36e5]);
  const noCatalog = { ...db, prepare: (sql) => { if (/FROM catalog/.test(sql)) throw new Error('catalog read'); return db.prepare(sql); } };
  expect((await call({ DB: noCatalog }, '/api/trending')).status).toBe(200);
  db.raw.run('UPDATE views SET at = ?', [NOW - 37 * 36e5]);
  const seen = [], prepare = db.prepare;
  db.prepare = (sql) => { seen.push(sql); return prepare(sql); };
  expect((await call({ DB: { ...db } }, '/api/trending')).status).toBe(200);
  expect(seen.some((q) => /FROM catalog/.test(q))).toBe(true);
});

test('export and view need the ingest key', async () => {
  const e = env(seed());
  expect((await call(e, '/api/export?table=products')).status).toBe(401);
  expect((await call(e, '/api/view?name=core', { method: 'POST', body: '{}' })).status).toBe(401);
});
