import { expect, test } from 'bun:test';
import worker from '../src/index.js';
import { fakeD1 } from './fake-d1.js';

const request = (path) => worker.fetch(new Request(`https://ranker.flisk.si${path}`), { DB: fakeD1() });

test('robots.txt advertises sitemap.xml (#2)', async () => {
  const res = await request('/robots.txt');
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('Sitemap: https://ranker.flisk.si/sitemap.xml');
});

test('sitemap.xml lists core Ranker routes (#2)', async () => {
  const res = await request('/sitemap.xml');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/xml');
  const body = await res.text();
  expect(body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  expect(body).toContain('<loc>https://ranker.flisk.si/</loc>');
  expect(body).toContain('<loc>https://ranker.flisk.si/submit</loc>');
});
