import { expect, test } from 'bun:test';
import { handle } from '../src/index.js';
import { LANG_LIST } from '../src/i18n.js';
import { fakeD1 } from './fake-d1.js';
import { fakeGithub } from './fixtures.js';

const NOW = Date.UTC(2026, 10, 16, 12);
const call = (path, headers = {}) => handle(new Request('https://ranker.flisk.si' + path, { headers }), { DB: fakeD1() }, { fetch: fakeGithub({}, {}), now: () => NOW });
const page = async (path, headers) => (await call(path, headers)).text();

// The <details class="lang"> block in the header, and its rows.
const picker = (html) => {
  const m = /<details class="lang">[\s\S]*?<\/details>/.exec(html);
  expect(m).not.toBeNull();
  return m[0];
};
const rows = (html) => [...picker(html).matchAll(/<a href="([^"]*)" hreflang="([^"]*)" lang="([^"]*)"( aria-current="true")?>/g)]
  .map((r) => ({ href: r[1], hreflang: r[2], lang: r[3], current: !!r[4] }));
const labels = (html) => [...picker(html).matchAll(/<a [^>]*>\s*<span>([^<]*)<\/span>/g)].map((r) => r[1]);

test('the header lists exactly the languages this site serves, English first, in their own names', async () => {
  const h = await page('/');
  expect(LANG_LIST.map((l) => l.code)).toEqual(['en', 'fr']);
  expect(rows(h).map((r) => r.lang)).toEqual(['en', 'fr']);
  expect(labels(h)).toEqual(['English', 'Français']);
  expect(rows(h).map((r) => r.hreflang)).toEqual(['en', 'fr']);
});

test('the picker is a real details/summary in the header, labelled Language, with one picker only', async () => {
  const h = await page('/');
  expect(picker(h)).toContain('<summary aria-label="Language">');
  expect(h.match(/class="lang"/g).length).toBe(1);
  expect(h).toMatch(/<nav>[\s\S]*<details class="lang">[\s\S]*<\/nav>/);
  expect(picker(h)).not.toContain('chevron');
});

test('the current language is marked with aria-current; the pill shows its short label', async () => {
  const en = await page('/');
  expect(rows(en).find((r) => r.lang === 'en').current).toBe(true);
  expect(rows(en).find((r) => r.lang === 'fr').current).toBe(false);
  expect(picker(en)).toContain('<span>EN</span></summary>');

  const fr = await page('/fr/');
  expect(rows(fr).find((r) => r.lang === 'fr').current).toBe(true);
  expect(rows(fr).find((r) => r.lang === 'en').current).toBe(false);
  expect(picker(fr)).toContain('<span>FR</span></summary>');
});

test('a translated page links each row to the same page in that language', async () => {
  const en = rows(await page('/submit'));
  expect(en.find((r) => r.lang === 'en').href).toBe('/submit');
  expect(en.find((r) => r.lang === 'fr').href).toBe('/fr/submit');

  const fr = rows(await page('/fr/submit'));
  expect(fr.find((r) => r.lang === 'en').href).toBe('/submit');
  expect(fr.find((r) => r.lang === 'fr').href).toBe('/fr/submit');

  const home = rows(await page('/fr/'));
  expect(home.find((r) => r.lang === 'en').href).toBe('/');
  expect(home.find((r) => r.lang === 'fr').href).toBe('/fr/');
});

test('a page with no translation keeps English on itself and sends French to the French home', async () => {
  for (const [path, own] of [['/compare', '/compare'], ['/live', '/live'], ['/badges', '/badges']]) {
    const r = rows(await page(path));
    expect(r.find((x) => x.lang === 'en').href).toBe(own);
    expect(r.find((x) => x.lang === 'fr').href).toBe('/fr/');
  }
});

test('the picker never redirects by browser language', async () => {
  const res = await call('/', { 'Accept-Language': 'fr-FR,fr;q=0.9', 'Accept': 'text/html' });
  expect(res.status).toBe(200);
  expect(res.headers.get('location')).toBeNull();
  const h = await res.text();
  expect(h).toContain('<html lang="en">');
  expect(h).not.toContain('navigator.language');
  expect(h).not.toContain('Accept-Language');
});

test('Escape and an outside click close the open picker', async () => {
  const h = await page('/');
  expect(h).toContain("details.lang[open]");
  expect(h).toContain("e.key!=='Escape'");
});
