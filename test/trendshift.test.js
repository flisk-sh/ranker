import { expect, test } from 'bun:test';
import { MIN_DAILY, PAGES, parseRepos, run } from '../scripts/trendshift.mjs';
import { mark } from '../src/page.js';

// Shaped like trendshift.io today: each row links to /repositories/<id> with owner/repo as the text; the only github.com links
// are sponsor ads and the footer.
const row = (id, name) => `<div class="row"><a href="https://trendshift.io/repositories/${id}"><img src="/x.png"><span>${name.split('/')[0]}</span>/<span>${name.split('/')[1]}</span></a><p>desc</p></div>`;
const ads = '<a href="https://github.com/maximhq/bifrost?utm_source=trendshift.io">Bifrost</a><a href="https://github.com/Asymptote-Labs/agent-beacon?utm_source=trendshift.io">Beacon</a><a href="https://github.com/liweiyi88/onedump">onedump</a><a href="https://github.com/liweiyi88">GitHub</a>';
const names = Array.from({ length: MIN_DAILY }, (_, i) => `owner${i}/repo${i}`);
const daily = names.map((n, i) => row(100 + i, n)).join('') + ads;

test('parseRepos reads the repos Trendshift lists and ignores sponsors and the footer', () => {
  expect(parseRepos(daily)).toEqual(names);
  expect(parseRepos(daily)).not.toContain('maximhq/bifrost');
});

test('parseRepos takes owner/repo text, dedupes case-insensitively, and skips anchors that are not a name', () => {
  const html = '<a href="/repositories/1">RinDig/icm-architect</a><a href="/repositories/1"><img src="x"></a><a href="/repositories/2">rindig/ICM-architect</a>'
    + '<a href="/repositories/3">Read more</a><a href="/topics/ai-skills">#AI skills</a><a href="/repositories/4">a/b.git</a><a href="/repositories/5">x &amp; y/z</a>';
  expect(parseRepos(html)).toEqual(['RinDig/icm-architect', 'a/b']);
});

test('parseRepos rejects broken or nested markup instead of guessing', () => {
  expect(parseRepos('<a href="/repositories/1"><scr<b>ipt>a/b</a><a href="/repositories/2">&lt;script&gt;x/y</a>')).toEqual([]);
});

test('parseRepos is empty for markup it does not know', () => {
  expect(parseRepos('<div>nothing</div>')).toEqual([]);
  expect(parseRepos('')).toEqual([]);
});

function fake({ pages = {}, submit = () => 200 } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push(url);
    const u = new URL(url);
    if (u.hostname === 'trendshift.io') {
      const body = pages[u.pathname];
      return body === undefined ? new Response('', { status: 404 }) : new Response(body);
    }
    return new Response(JSON.stringify({}), { status: submit(JSON.parse(init.body).url) });
  };
  return { fetchFn, calls };
}

test('run submits the repos from every page once, in page order, and never a sponsor', async () => {
  const { fetchFn, calls } = fake({ pages: { '/': daily, '/live-mentions': row(1, 'a/b') + row(2, 'owner0/repo0'), '/yearly': row(3, 'c/d') } });
  const r = await run({ fetchFn, base: 'http://x', log() {} });
  expect(r).toEqual({ seen: MIN_DAILY + 2, added: MIN_DAILY + 2, failed: 0 });
  const sent = calls.filter((u) => u === 'http://x/api/submit').length;
  expect(sent).toBe(MIN_DAILY + 2);
  expect(PAGES[0]).toBe('/');
});

test('run counts a failed submit', async () => {
  const { fetchFn } = fake({ pages: { '/': daily }, submit: (u) => (u.endsWith('/owner3/repo3') ? 422 : 200) });
  expect(await run({ fetchFn, base: 'http://x', log() {} })).toEqual({ seen: MIN_DAILY, added: MIN_DAILY - 1, failed: 1 });
});

test('run stops submitting on a 429', async () => {
  const { fetchFn, calls } = fake({ pages: { '/': daily }, submit: (u) => (u.endsWith('/owner2/repo2') ? 429 : 200) });
  await run({ fetchFn, base: 'http://x', log() {} });
  expect(calls.filter((u) => u === 'http://x/api/submit').length).toBe(3);
});

test('run fails loudly when the daily page gives fewer repos than expected, after still seeding the other pages', async () => {
  const { fetchFn, calls } = fake({ pages: { '/': ads + row(1, 'a/b'), '/weekly': row(2, 'c/d') } });
  await expect(run({ fetchFn, base: 'http://x', log() {} })).rejects.toThrow(/markup probably changed/);
  expect(calls.filter((u) => u === 'http://x/api/submit').length).toBe(2);
});

test('run fails when Trendshift gives nothing', async () => {
  await expect(run({ fetchFn: async () => new Response('', { status: 500 }), log() {} })).rejects.toThrow();
});

test('mark shows the owner avatar over the letter tile, and skips a bad owner', () => {
  const m = mark({ slug: 'facebook-react', name: 'react', repo: 'facebook/react' }, 38);
  expect(m).toContain('https://github.com/facebook.png?size=76');
  expect(m).toContain('>R<');
  expect(mark({ slug: 'x', name: 'x', repo: '"><script>/y' })).not.toContain('<img');
});
