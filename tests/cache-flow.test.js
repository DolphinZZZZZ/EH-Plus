import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../extension/preload-engine.js';
import { hasBudgetHeadroom, readerStore } from '../extension/reader-memory.js';

const page = n => engine.classifyEhPage('https://exhentai.org/s/token' + n + '/400-' + n);
const gallery = engine.classifyEhPage('https://exhentai.org/g/400/abc/');
const image = 'https://dummy.hath.network/fixture/image.jpg';
const navigation = { nextReaderUrl: page(2).url, prevReaderUrl: null };
function fixture(rows = []) {
  const data = new Map(rows.map(row => [row.pageKey, row]));
  const calls = [];
  const store = {
    get: async key => data.get(key),
    put: async row => data.set(row.pageKey, row)
  };
  const fetchImpl = async url => {
    calls.push(url);
    if (url === image) return new Response('bytes', { headers: { 'Content-Type': 'image/jpeg' } });
    if (url === page(1).url) return new Response('<a id="next" href="' + page(2).url + '">next</a>');
    if (url === page(2).url) return new Response('<img id="img" src="' + image + '">');
    throw Error('unexpected ' + url);
  };
  const preload = context => engine.runPreloadFromContext(context, { preloadAhead: 1 }, {}, { store, fetchImpl });
  return { store, data, calls, preload, fetchImpl };
}

test('a shared image skips both preload paths, retaining the referring page links', async () => {
  const { calls, preload } = fixture([
    { ...page(1), ...navigation },
    { ...page(2), canonicalPageKey: '900:8', nextReaderUrl: page(3).url, prevReaderUrl: page(1).url },
    { pageKey: '900:8', imageBlob: new Blob(['bytes'], { type: 'image/jpeg' }) }
  ]);
  assert.equal((await preload(page(1))).failed, 0);
  assert.equal((await preload({ ...gallery, readerUrls: [page(2).url] })).failed, 0);
  assert.deepEqual(calls, []);
});

test('a broken pointer or missing directory file does not suppress the download', async () => {
  for (const row of [{ canonicalPageKey: '900:8' }, { canonicalPageKey: '400:2' }, { directoryImageFile: '400/2.jpg' }]) {
    const { calls, preload, store } = fixture([{ ...page(1), ...navigation }, { ...page(2), ...row }]);
    store.hasImageFile = async () => false;
    await preload(page(1));
    assert.deepEqual(calls, [page(2).url, image]);
  }
});

test('DOM navigation supersedes unknown external-fill links and skips duplicate document requests', async () => {
  const { calls, preload } = fixture([{ ...page(1), nextReaderUrl: null, prevReaderUrl: null, source: 'external-image-cache-fill' }]);
  await preload({ ...page(1), navigation });
  assert.deepEqual(calls, [page(2).url, image]);
});

test('overlapping reader sessions fetch each document and body once', async () => {
  const { calls, preload } = fixture();
  await Promise.all([preload(page(1)), preload(page(1))]);
  assert.deepEqual(calls, [page(1).url, page(2).url, image]);
});

test('metadata-only pages with trustworthy navigation reuse the H@H URL', async () => {
  const { calls, preload } = fixture([{ ...page(1), ...navigation }, {
    ...page(2), pageUrl: page(2).url, imageUrl: image, nextReaderUrl: page(3).url, prevReaderUrl: page(1).url
  }]);
  await preload(page(1));
  assert.deepEqual(calls, [image]);
});

test('display uses the downloaded bytes before disk finishes and shares the work with preload and a second viewer', async () => {
  const { store, calls, fetchImpl, preload } = fixture([{ ...page(1), ...navigation }]);
  const save = store.put;
  let finish;
  store.put = row => new Promise(resolve => { finish = () => resolve(save(row)); });
  const view = () => engine.loadReaderImageForDisplay(store, page(2), image, { nextReaderUrl: page(3).url }, fetchImpl, assert.fail);
  const first = await view();
  assert.equal(await first.imageBlob.text(), 'bytes');
  const second = view();
  const background = preload(page(1));
  await new Promise(resolve => setImmediate(resolve));
  finish();
  assert.equal((await second).nextReaderUrl, page(3).url);
  assert.equal((await background).failed, 0);
  assert.deepEqual(calls, [image]);
});

test('a failed store write cannot hide a good download or strand the page lock', async () => {
  const { store, calls, fetchImpl } = fixture();
  const errors = [];
  store.put = async () => { throw Error('quota'); };
  for (let i = 0; i < 2; i++) {
    const result = await engine.loadReaderImageForDisplay(store, page(2), image, {}, fetchImpl, e => errors.push(e.message));
    assert.equal(result.imageBytes, 5);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(calls, [image, image]);
  assert.deepEqual(errors, ['quota', 'quota']);
});

test('a URL-only fill and a managed viewer also share the same in-flight image response', async () => {
  const { store, calls, fetchImpl } = fixture();
  const delayed = async url => {
    await new Promise(resolve => setImmediate(resolve));
    return fetchImpl(url);
  };
  await Promise.all([
    engine.loadReaderImageForDisplay(store, page(1), image, navigation, delayed, assert.fail),
    engine.buildExternalResourceCacheFillRecord({ url: image }, { store, fetchImpl: delayed })
  ]);
  assert.deepEqual(calls, [image]);
});

test('navigation rejects other sites, galleries, skipped pages and retry URLs', () => {
  for (const url of ['https://example.test/s/token/400-2', page(2).url.replace('400-', '401-'), page(4).url, page(2).url + '?nl=a']) {
    assert.equal(engine.readerNavigation(page(1), { nextReaderUrl: url }).nextReaderUrl, null);
  }
  assert.equal(engine.isReaderImageUrl('https://fake.hath.network.example.test/a.jpg'), false);
  assert.equal(engine.isReaderImageUrl('http://dummy.hath.network/a.jpg'), false);
  assert.equal(engine.isReaderImageUrl(image), true);
});

test('bounded LRU shares a backend, isolates directories and drops entries on eviction and cleanup', async () => {
  let reads = 0;
  const base = {
    get: async () => { reads++; return null; },
    hydrate: async row => ({ ...row, dataUrl: 'data:image/jpeg;base64,YQ==' }),
    stripImages: async () => {}, put: async () => {}
  };
  const scope = {};
  const a = readerStore(base, scope);
  const b = readerStore(base, scope);
  for (let i = 1; i <= 24; i++) await a.hydrate(page(i));
  assert.ok((await b.readFast('400:1')).dataUrl);
  await a.hydrate(page(25));
  assert.equal(await b.readFast('400:2'), null);
  assert.equal(await readerStore(base, {}).readFast('400:1'), null);
  assert.equal(reads, 2);
  await a.put(page(25));
  assert.equal(await b.readFast('400:25'), null);
  await a.stripImages([page(1)]);
  assert.equal(await b.readFast('400:1'), null);
});

test('capacity fast path only applies with current, conservative headroom', async () => {
  const store = readerStore({ put: async () => {}, clear: async () => {} }, {});
  const usage = store.session.usage = { at: Date.now(), changes: 0, bytes: 0 };
  const check = () => hasBudgetHeadroom(store.session.usage, 5000000, 100, { imageBytes: 500 });
  assert.equal(check(), true);
  await store.put({ imageBytes: 900000 });
  assert.equal(check(), false);
  usage.bytes = 0;
  usage.at -= 31000;
  assert.equal(check(), false);
  await store.clear();
  assert.equal(store.session.usage, null);
});
