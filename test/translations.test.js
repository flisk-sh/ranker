import { test, expect } from 'bun:test';
import { handle } from '../src/index.js';
import { LANGS, tr } from '../src/i18n.js';
import { fakeD1 } from './fake-d1.js';
import { fakeGithub } from './fixtures.js';

const NOW = Date.UTC(2026, 10, 16, 12);
const call = (path) => handle(new Request('https://ranker.flisk.si' + path), { DB: fakeD1() }, { fetch: fakeGithub({}, {}), now: () => NOW });
const text = async (path) => (await call(path)).text();
const link = (lang, path) => `<link rel="alternate" hreflang="${lang}" href="https://ranker.flisk.si${path}">`;
const hreflangs = (path) => link('en', path) + link('fr', '/fr' + path) + link('zh', '/zh' + path) + link('x-default', path);

const EN = { home: 'Where products rise.', submit: 'Get listed, get ranked, wear the badge.' };
const TRANSLATED = [
  { lang: 'fr', og: 'fr_FR', home: 'Là où les produits montent.', submit: 'Soyez listé, soyez classé, affichez le badge.' },
  { lang: 'zh', og: 'zh_CN', home: '好产品，在这里崛起。', submit: '收录产品，获得排名，展示徽章。' },
];

test('English stays the default, in English, with hreflang to every language', async () => {
  const home = await text('/');
  expect(home).toContain('<html lang="en">');
  expect(home).toContain(EN.home);
  expect(home).toContain(hreflangs('/'));
  expect(home).toContain('<link rel="canonical" href="https://ranker.flisk.si/">');
  const submit = await text('/submit');
  expect(submit).toContain(EN.submit);
  expect(submit).toContain(hreflangs('/submit'));
});

test('every language but English is covered here', () => {
  expect(TRANSLATED.map((t) => t.lang)).toEqual(LANGS.filter((l) => l !== 'en'));
});

for (const { lang, og, home, submit } of TRANSLATED) {
  test(`/${lang} and /${lang}/ are the translated home, with the same hreflang set and links in that language`, async () => {
    for (const path of [`/${lang}`, `/${lang}/`]) {
      const res = await call(path);
      expect(res.status).toBe(200);
      const h = await res.text();
      expect(h).toContain(`<html lang="${lang}">`);
      expect(h).toContain(`<meta property="og:locale" content="${og}">`);
      expect(h).toContain(home);
      expect(h).not.toContain(EN.home);
      expect(h).toContain(hreflangs('/'));
      expect(h).toContain(`<link rel="canonical" href="https://ranker.flisk.si/${lang}/">`);
      expect(h).toContain(`href="/${lang}/submit"`);
      expect(h).toContain(`href="/${lang}/?period=weekly"`);
    }
  });

  test(`/${lang}/submit is the translated submit page`, async () => {
    const h = await text(`/${lang}/submit`);
    expect(h).toContain(`<html lang="${lang}">`);
    expect(h).toContain(submit);
    expect(h).toContain(hreflangs('/submit'));
    expect(h).toContain(`<link rel="canonical" href="https://ranker.flisk.si/${lang}/submit">`);
  });

  test(`other /${lang}/<x> paths are not captured: they stay GitHub owner paths`, async () => {
    expect(await text(`/${lang}/compare`)).not.toContain(`<html lang="${lang}">`);
  });

  test(`every string the templates look up is translated in ${lang}`, async () => {
    const src = await Bun.file(new URL('../src/page.js', import.meta.url)).text();
    const keys = [...src.matchAll(/\bT\('([^']+)'\)/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(50);
    const same = new Set(['.', 'Badges']); // French writes these like English
    expect(keys.filter((k) => !same.has(k) && tr(lang, k) === k)).toEqual([]);
  });
}
