import { expect, test } from 'bun:test';
import worker from '../src/index.js';
import { fakeD1 } from './fake-d1.js';

test('a second isolate reads the catalog from the shared cache, not D1', async () => {
  const store = new Map();
  globalThis.caches = { default: {
    match: async (k) => (store.has(k) ? new Response(store.get(k)) : undefined),
    put: async (k, r) => { store.set(k, await r.text()); },
    delete: async (k) => store.delete(k),
  } };
  try {
    const get = (db, path = '/api/trending', headers) => worker.fetch(new Request('https://ranker.flisk.si' + path, { headers }), { DB: db }, { waitUntil() {} });
    await get(fakeD1());
    await new Promise((r) => setTimeout(r, 0));
    expect(store.has('https://ranker.flisk.si/__catalog')).toBe(true);
    const cold = fakeD1();
    cold.prepare = () => { throw new Error('D1 was read'); };
    expect((await get(cold, '/api/trending?period=weekly')).status).toBe(200);
  } finally { delete globalThis.caches; }
});

test('a repeated signed-out GET is answered from the cache with the same headers; a signed-in one is not', async () => {
  const store = new Map();
  globalThis.caches = { default: {
    match: async (k) => store.get(k)?.clone(),
    put: async (k, r) => { store.set(k, r); },
    delete: async (k) => store.delete(k),
  } };
  try {
    const db = fakeD1();
    const get = (headers) => worker.fetch(new Request('https://ranker.flisk.si/badges', { headers }), { DB: db }, { waitUntil() {} });
    const first = await get();
    const body = await first.text();
    const key = 'https://ranker.flisk.si/__page/badges';
    expect(store.get(key).headers.get('cache-control')).toBe('public, max-age=300');
    store.set(key, new Response(body + '<!--hit-->', store.get(key)));
    const second = await get();
    expect(await second.text()).toEndWith('<!--hit-->');
    expect(second.headers.get('cache-control')).toBe(first.headers.get('cache-control'));
    expect(second.headers.has('x-client-cache-control')).toBe(false);
    expect(await (await get({ cookie: 'rk_user=a.b' })).text()).not.toContain('<!--hit-->');
  } finally { delete globalThis.caches; }
});
