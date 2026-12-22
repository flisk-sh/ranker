import { expect, test } from 'bun:test';
import { run as languages } from '../scripts/languages.mjs';
import { listed } from '../scripts/listed.mjs';
import { MIN_DAILY, run as trendshift } from '../scripts/trendshift.mjs';
import worker from '../src/index.js';

const list = (repos) => new Response(JSON.stringify(repos.map((repo) => ({ slug: 'x', repo }))));

test('listed reads the repos in lower case, and is empty when the list does not answer', async () => {
  expect(await listed(async () => list(['Owner/Repo']), 'http://x')).toEqual(new Set(['owner/repo']));
  expect(await listed(async () => new Response('', { status: 500 }), 'http://x')).toEqual(new Set());
  expect(await listed(async () => { throw new Error('down'); }, 'http://x')).toEqual(new Set());
});

test('trendshift submits only the repos that are not listed yet', async () => {
  const sent = [];
  const html = Array.from({ length: MIN_DAILY }, (_, i) => `<a href="/repositories/${i}">Owner${i}/repo${i}</a>`).join('');
  const fetchFn = async (url, init) => {
    if (url === 'https://trendshift.io/') return new Response(html);
    if (new URL(url).hostname === 'trendshift.io') return new Response('', { status: 404 });
    if (url === 'http://x/api/repos') return list(Array.from({ length: MIN_DAILY - 1 }, (_, i) => `owner${i}/Repo${i}`));
    sent.push(JSON.parse(init.body).url);
    return new Response('{}');
  };
  const r = await trendshift({ fetchFn, base: 'http://x', log() {} });
  expect(sent).toEqual([`https://github.com/Owner${MIN_DAILY - 1}/repo${MIN_DAILY - 1}`]);
  expect(r).toEqual({ seen: MIN_DAILY, added: MIN_DAILY, failed: 0 });
});

test('languages submits only the repos that are not listed yet', async () => {
  const sent = [];
  const fetchFn = async (url, init) => {
    if (new URL(url).hostname === 'api.github.com') return new Response(JSON.stringify({ items: [{ full_name: 'A/b' }, { full_name: 'new/one' }] }));
    if (url === 'http://x/api/repos') return list(['a/B', 'aaif-goose/goose', 'aardappel/lobster']);
    sent.push(JSON.parse(init.body).url);
    return new Response('{}');
  };
  const r = await languages({ fetchFn, base: 'http://x', hour: 0, sleep: async () => {}, log() {} });
  expect(sent).toEqual(['https://github.com/new/one']);
  expect(r).toEqual({ found: 4, ok: 4, failed: 0 });
});

test('robots.txt keeps crawlers off the endless comparison links', async () => {
  const body = await (await worker.fetch(new Request('https://ranker.flisk.si/robots.txt'), {}, {})).text();
  expect(body).toContain('Disallow: /compare?\n');
});
