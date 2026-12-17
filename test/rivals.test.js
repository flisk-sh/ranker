import { test, expect } from 'bun:test';
import { handle } from '../src/index.js';
import { competitors } from '../src/rivals.js';
import { buildView } from '../src/view.js';
import { fakeD1 } from './fake-d1.js';

const row = (slug, name, tagline, topics = '', stars = 1) => ({ slug, repo: slug.replace('-', '/'), name, tagline, topics, stars });
const FREEFALL = row('w-freefall', 'freefall', 'Voice and screen agent for macOS', 'computer-use', 900);
const CLONE = row('s-opensky', 'opensky', 'Voice screen agent for macOS', 'computer-use');
const CONTROL = row('f-control', 'control', 'Say it and your Mac does it', 'freefall-alternative');
const OTHER = [row('a-http', 'http', 'A small HTTP server in Python'), row('a-css', 'css', 'Styles for dashboards'), row('a-say', 'dotfiles', 'What I say and do on my Mac')];
const ALL = [FREEFALL, CLONE, CONTROL, ...OTHER];

test('finds repos that describe the same job, and nothing unrelated', () => {
  const of = competitors([FREEFALL, CLONE, ...OTHER]);
  expect(of('w-freefall')).toEqual(['s-opensky']);
  expect(of('a-http')).toEqual([]);
  expect(of('ghost')).toEqual([]);
});

test('a repo that names a competitor comes first, both ways', () => {
  const of = competitors(ALL);
  expect(of('w-freefall')).toEqual(['f-control', 's-opensky']);
  expect(of('f-control')[0]).toBe('w-freefall');
});

test('"alternative to <name>" in the description counts, and a shared name means the most starred', () => {
  const small = row('x-freefall', 'freefall', 'A game about parachutes');
  const said = row('b-talker', 'talker', 'An alternative to Freefall for Linux');
  const of = competitors([small, FREEFALL, said]);
  expect(of('b-talker')).toEqual(['w-freefall']);
  expect(of('x-freefall')).toEqual([]);
});

function setup() {
  const env = { DB: fakeD1(), INGEST_KEY: 'k' }, now = Date.UTC(2026, 11, 17, 12);
  for (const p of ALL) {
    env.DB.raw.run('INSERT INTO products (slug, repo, name, tagline, topics, created) VALUES (?,?,?,?,?,1)', [p.slug, p.repo, p.name, p.tagline, p.topics]);
    env.DB.raw.run('INSERT INTO snapshots (slug, day, stars) VALUES (?,?,?)', [p.slug, '2026-12-17', p.stars]);
  }
  const call = (path, init) => handle(new Request('https://ranker.flisk.si' + path, init), env, { now: () => now });
  return { env, call };
}
const COMPARE = 'href="/compare?p=w-freefall,f-control,s-opensky">';

test('the product page lists competitors and compares them', async () => {
  const { call } = setup();
  const page = await (await call('/w/freefall')).text();
  expect(page).toContain(COMPARE);
  expect(page).toContain('href="/compare?p=w-freefall,f-control">vs</a>');
});

test('with a view, the page uses the competitors the job worked out', async () => {
  const { env, call } = setup();
  const view = buildView({ products: ALL.map((p) => env.DB.raw.query('SELECT * FROM products WHERE slug = ?').get(p.slug)), snaps: ALL.map((p) => ({ slug: p.slug, day: '2026-12-17', stars: p.stars, forks: 0 })), mentions: [] }, '2026-12-17');
  expect(view.rivals['w-freefall']).toEqual(['f-control', 's-opensky']);
  for (const name of ['won', 'extra', 'core', 'rivals']) {
    const r = await call('/api/view?name=' + name, { method: 'POST', headers: { authorization: 'Bearer k' }, body: JSON.stringify(view[name]) });
    expect(r.status).toBe(200);
  }
  expect(await (await call('/w/freefall')).text()).toContain(COMPARE);
});
