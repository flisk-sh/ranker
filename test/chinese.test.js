import { test, expect } from 'bun:test';
import { handle } from '../src/index.js';
import { LANGS, tr } from '../src/i18n.js';
import { fakeD1 } from './fake-d1.js';
import { fakeGithub } from './fixtures.js';

const NOW = Date.UTC(2026, 10, 16, 12);
const call = (path) => handle(new Request('https://ranker.flisk.si' + path), { DB: fakeD1() }, { fetch: fakeGithub({}, {}), now: () => NOW });
const text = async (path) => (await call(path)).text();
const link = (lang, href) => `<link rel="alternate" hreflang="${lang}" href="https://ranker.flisk.si${href}">`;

test('/zh and /zh/ are the Chinese home, with Chinese links', async () => {
  for (const path of ['/zh', '/zh/']) {
    const res = await call(path);
    expect(res.status).toBe(200);
    const h = await res.text();
    expect(h).toContain('<html lang="zh">');
    expect(h).toContain('<meta property="og:locale" content="zh_CN">');
    expect(h).toContain('好产品，在这里崛起。');
    expect(h).not.toContain('Where products rise.');
    expect(h).toContain('<link rel="canonical" href="https://ranker.flisk.si/zh/">');
    expect(h).toContain('href="/zh/submit"');
    expect(h).toContain('href="/zh/?period=weekly"');
    expect(h).toContain('<span>ZH</span></summary>');
  }
});

test('/zh/submit is the Chinese submit page', async () => {
  const h = await text('/zh/submit');
  expect(h).toContain('<html lang="zh">');
  expect(h).toContain('收录产品，获得排名，展示徽章。');
  expect(h).toContain('<link rel="canonical" href="https://ranker.flisk.si/zh/submit">');
});

test('every language of a page carries the same hreflang set, with English as x-default', async () => {
  for (const page of ['/', '/submit']) {
    const set = link('en', page) + link('fr', '/fr' + page) + link('zh', '/zh' + page) + link('x-default', page);
    for (const p of ['', '/fr', '/zh']) expect(await text(p + page)).toContain(set);
  }
});

test('other /zh/<x> paths are not captured: they stay GitHub owner paths', async () => {
  expect(await text('/zh/compare')).not.toContain('<html lang="zh">');
});

test('every string the templates look up is translated in every language', async () => {
  const src = await Bun.file(new URL('../src/page.js', import.meta.url)).text();
  const keys = [...src.matchAll(/\bT\('([^']+)'\)/g)].map((m) => m[1]);
  expect(keys.length).toBeGreaterThan(50);
  const same = new Set(['.', 'Badges']); // French writes these like English
  for (const lang of LANGS.filter((l) => l !== 'en')) {
    expect(keys.filter((k) => !same.has(k) && tr(lang, k) === k)).toEqual([]);
  }
});
