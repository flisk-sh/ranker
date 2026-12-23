import { expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../src/index.js';
import { shell } from '../src/page.js';
import { fakeD1 } from './fake-d1.js';

// Flisk Sans is the one typeface of every Flisk site: one shared stylesheet, no text font file in this repo.
const SHEET = '<link rel="stylesheet" href="https://flisk.si/assets/fonts/flisk-sans.css?v=1">';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('every page kind links the shared stylesheet and draws text in Flisk Sans', async () => {
  const notFound = await (await worker.fetch(new Request('https://ranker.test/no-such-page'), { DB: fakeD1() })).text();
  const pages = [shell('Test', '<p>x</p>'), shell('Test', '<p>x</p>', { lang: 'fr' }), notFound, read('../public/privacy/index.html')];
  for (const html of pages) {
    expect(html).toContain(SHEET);
    expect(html).toMatch(/Flisk Sans/);
    expect(html).not.toMatch(/fonts\.googleapis|Inter,|Inter'/);
  }
  expect(pages[0]).toContain("font:400 16px/1.55 'Flisk Sans'");
});

test('the policy lets the stylesheet and the font files in', async () => {
  const res = await worker.fetch(new Request('https://ranker.test/no-such-page'), { DB: fakeD1() });
  const csp = res.headers.get('content-security-policy');
  expect(csp).toMatch(/style-src [^;]*https:\/\/flisk\.si/);
  expect(csp).toMatch(/font-src [^;]*https:\/\/raw\.githubusercontent\.com/);
});

test('only the code font is self-hosted, and the privacy notice names where Flisk Sans loads from', () => {
  const files = readdirSync(new URL('../public/fonts/', import.meta.url));
  expect(files.filter((f) => /inter/i.test(f))).toEqual([]);
  expect(read('../public/fonts/fonts-5f2feb50.css')).not.toContain("'Inter'");
  for (const text of [read('../PRIVACY.md'), read('../public/privacy/index.html')]) {
    expect(text).toContain('raw.githubusercontent.com');
    expect(text).toContain('GitHub receives your IP address');
  }
});
