import { test, expect } from 'bun:test';
import { handle } from '../src/index.js';
import { alternatives, rivalsOf } from '../src/rivals.js';
import { run } from '../scripts/languages.mjs';
import { fakeD1 } from './fake-d1.js';
import { fakeGithub } from './fixtures.js';

const FREEFALL = 'walidboulanouar/freefall', CONTROL = 'flisk-sh/control';
const row = (repo, language = '', topics = '') => ({ slug: repo.replace('/', '-'), repo, language, topics });

test('rivals go both ways and ignore case', () => {
  expect(rivalsOf(FREEFALL)).toEqual([CONTROL]);
  expect(rivalsOf('Flisk-SH/Control')).toEqual([FREEFALL]);
  expect(rivalsOf('a/b')).toEqual([]);
});

test('alternatives list rivals, then shared topics, then the same language', () => {
  const p = row(FREEFALL, 'Python', 'macos,computer-use');
  const rows = [row('a/python', 'Python'), row('a/topics', 'Go', 'macos,computer-use'), row(CONTROL, 'Swift'), row('a/other'), p];
  const { rivals, alts } = alternatives(p, rows);
  expect(rivals.map((r) => r.repo)).toEqual([CONTROL]);
  expect(alts.map((r) => r.repo)).toEqual([CONTROL, 'a/topics', 'a/python', 'a/other']);
});

test('the product page compares a product with its rival', async () => {
  const env = { DB: fakeD1() };
  const deps = { fetch: fakeGithub({ [FREEFALL]: { stars: 900 }, [CONTROL]: { stars: 1 } }, {}), now: () => Date.UTC(2026, 11, 17, 12) };
  const call = (path, init) => handle(new Request('https://ranker.flisk.si' + path, init), env, deps);
  for (const repo of [FREEFALL, CONTROL]) await call('/api/submit', { method: 'POST', body: JSON.stringify({ url: `https://github.com/${repo}` }) });
  const page = await (await call('/' + FREEFALL)).text();
  expect(page).toContain('href="/compare?p=walidboulanouar-freefall,flisk-sh-control">');
  expect(page).toContain('>vs</a>');
  const both = await (await call('/compare?p=walidboulanouar-freefall,flisk-sh-control')).text();
  expect(both).toContain('freefall vs control');
  expect(await (await call('/' + CONTROL)).text()).toContain('href="/compare?p=flisk-sh-control,walidboulanouar-freefall">');
});

test('the seeder lists every rival, so there is something to compare with', async () => {
  const bodies = [];
  const fetchFn = async (url, init) => {
    if (url.includes('api.github.com')) return new Response(JSON.stringify({ items: [] }));
    bodies.push(init.body);
    return new Response('{}');
  };
  await run({ fetchFn, base: 'http://x', hour: 0, sleep: async () => {}, log() {} });
  expect(bodies.join()).toContain(FREEFALL);
  expect(bodies.join()).toContain(CONTROL);
});
