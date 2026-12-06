import { expect, test } from 'bun:test';
import { handle } from '../src/index.js';
import { fakeD1 } from './fake-d1.js';

const now = Date.parse('2026-11-30T12:00:00Z');
const db = fakeD1();
const putProduct = db.prepare('INSERT INTO products (slug, repo, name, tagline, language, topics, created) VALUES (?,?,?,?,?,?,?)');
const putSnapshot = db.prepare('INSERT INTO snapshots (slug, day, stars, forks) VALUES (?,?,?,?)');
for (let i = 1; i <= 105; i++) {
  const slug = 'fixture-' + String(i).padStart(3, '0');
  await putProduct.bind(slug, 'sample/' + slug, 'Fixture product ' + i, 'A developer tool for a large multi-service workspace, with a documented command-line interface and deterministic example projects.', 'TypeScript', 'cli,dev', now).run();
  for (let day = 1; day <= 30; day++) {
    await putSnapshot.bind(slug, '2026-11-' + String(day).padStart(2, '0'), 1000 * day + (106 - i) * day, 40 + i).run();
  }
}
const get = (path, init) => handle(new Request('https://ranker.flisk.si' + path, init), { DB: db }, { now: () => now });
const rowLinks = (html) => [...html.matchAll(/data-r="(sample\/fixture-\d+)"/g)].map((match) => match[1]);

test('the ranking home keeps the first 50 chart rows below 120 KB', async () => {
  const response = await get('/');
  const html = await response.text();
  expect(new TextEncoder().encode(html).byteLength).toBeLessThan(120_000);
  expect(rowLinks(html)).toHaveLength(50);
  expect(html.match(/<polyline /g)).toHaveLength(50);
  expect(response.headers.get('cache-control')).toBe('public, max-age=300');
  expect((await get('/', { headers: { 'If-None-Match': response.headers.get('etag') } })).status).toBe(304);
});

test('the second set has its own link, language, validator and rows', async () => {
  const first = await (await get('/fr/?period=weekly&awesome=1')).text();
  const match = first.match(/id="rank-more" href="([^"]+)"/);
  expect(match?.[1]).toBe('/fr/?period=weekly&amp;awesome=1&amp;page=2#all');
  const second = await get(match[1].replaceAll('&amp;', '&'));
  const html = await second.text();
  expect(second.status).toBe(200);
  expect(html).toContain('<html lang="fr">');
  expect(html).toContain('href="/fr/?period=weekly&amp;awesome=1#all"');
  expect(rowLinks(html)).toHaveLength(50);
  expect(rowLinks(first).some((repo) => rowLinks(html).includes(repo))).toBe(false);
  const weekly = await get('/fr/?period=weekly&awesome=1');
  expect(second.headers.get('etag')).not.toBe(weekly.headers.get('etag'));
});

test('search still covers the full catalog, including rows outside both sections', async () => {
  const result = await (await get('/api/search?q=fixture-105')).json();
  expect(result.n).toBe(1);
  expect(result.html).toContain('sample/fixture-105');
});