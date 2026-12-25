import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { classifyEhPage, preloadReaderChain, createPreloadRequestGateFetch, fetchPreloadReader } from '../extension/preload-engine.js';
import { gallerySummaries, clearableImages, cacheBenefit } from '../shared/reading.js';
import { planImageCacheLimitCleanup, planRuntimeCleanup, protectionSettings } from '../shared/cleanup.js';
import { applyDirectoryDataSnapshot, mergeDirectoryLogs } from '../shared/directory-recovery.js';

const sw = readFileSync(new URL('../extension/service-worker.js', import.meta.url), 'utf8');
const content = readFileSync(new URL('../extension/content-script.js', import.meta.url), 'utf8');
function functions(source, names, globals) {
  const code = names.map(name => source.match(new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm'))[0]);
  return vm.runInNewContext(code.join('\n') + '\n;({' + names.join(',') + '})', globals);
}
const page = n => 'https://e-hentai.org/s/mock/601-' + n;
const image = 'https://example.test/2.jpg';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('one candidate survives asynchronous reconciliation once, even in two reader tabs', async () => {
  const first = classifyEhPage(page(1));
  const map = new Map([[first.pageKey, { nextReaderUrl: page(2), prevReaderUrl: null }]]);
  const store = { get: async key => map.get(key), put: async record => map.set(record.pageKey, record) };
  const calls = [];
  async function fetchImpl(url) {
    calls.push(url);
    await wait(15);
    return url === page(2) ? new Response('<img id="img" src="' + image + '">')
      : new Response(new Blob(['img'], { type: 'image/jpeg' }));
  }
  const run = () => preloadReaderChain(first, {
    store, limit: 6, settings: { globalConcurrency: 5 }, fetchImpl,
    reconcileQueue: async queue => { await wait(5); return queue; }
  });
  const runs = await Promise.all([run(), run()]);
  assert.deepEqual(calls, [page(2), image]);
  assert.ok(runs.every(run => run.queued === 1 && run.completed === 1 && run.failed === 0));
});

test('a stale page never passes the last network gate', async () => {
  const fetch = createPreloadRequestGateFetch(() => assert.fail('request sent'), async () => ({ pageSessionMatched: false }));
  await assert.rejects(fetch(page(1)), /stale-page-session/);
});

function scheduler() {
  const live = { activeRequests: 0 };
  const slots = { focusedTabId: null, limit: 1, inFlight: 0, waiters: [] };
  const ctx = {
    preloadLive: live, preloadScheduler: slots, normalizePositiveInteger: n => n,
    setTimeout, clearTimeout, PRELOAD_SLOT_WAIT_FAILSAFE_MS: 1000, Response, AbortSignal,
    chrome: { storage: {} }, preloadResumeAt: 0
  };
  const api = functions(sw, ['preloadTabIsFocused', 'acquirePreloadSlot', 'releasePreloadSlot',
    'wakePreloadWaiters', 'createPreloadSlotAwareFetch'], ctx);
  return { ctx, wrap: fn => api.createPreloadSlotAwareFetch(fn, { tabId: 1, limit: 1 }) };
}

test('global cap counts response bodies and releases slots after stream errors', async () => {
  const { ctx, wrap } = scheduler();
  let active = 0;
  let peak = 0;
  const fetch = wrap(async url => new Response(new ReadableStream({
    start(controller) {
      peak = Math.max(peak, ++active);
      setTimeout(() => {
        active--;
        if (url === 'fail') controller.error(new Error('broken stream'));
        else controller.close();
      }, 12);
    }
  })));
  const results = await Promise.allSettled(['a', 'fail', 'b'].map(url => fetch(url)));
  assert.equal(peak, 1);
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.equal(ctx.preloadLive.activeRequests, 0);
  assert.equal(ctx.preloadScheduler.inFlight, 0);
});

test('429 respects Retry-After without triggering image source replacement', async () => {
  const { ctx, wrap } = scheduler();
  const calls = [];
  const fetchImpl = wrap(async url => {
    calls.push(url);
    return url === page(2) ? new Response('<img id="img" src="' + image + '" onerror="nl(\'retry\')">')
      : new Response('busy', { status: 429, headers: { 'retry-after': '90' } });
  });
  await assert.rejects(fetchPreloadReader(classifyEhPage(page(2)), { fetchImpl }), /429/);
  await assert.rejects(fetchImpl('more'), /rate-limited/);
  assert.ok(ctx.preloadResumeAt > Date.now() + 85000);
  assert.deepEqual(calls, [page(2), image]);
});

test('default storage ignores an authorized previous directory for fast reads and logs', async () => {
  const stateMemoryCache = { settings: { storageMode: 'indexeddb', directoryLabel: 'old' } };
  const api = functions(sw, ['createFastPreloadStore', 'queueDirectoryLogsSnapshot'], {
    stateMemoryCache, directorySelectionInProgress: false,
    loadWritableDirectoryHandle: () => assert.fail('old directory accessed'),
    openPreloadDb: async () => 'indexeddb', createIndexedDbPreloadStore: db => db
  });
  assert.equal(await api.createFastPreloadStore(), 'indexeddb');
  api.queueDirectoryLogsSnapshot([]);
});

test('editing the allocation only saves the limit and never opens the directory reminder', async () => {
  const listeners = {};
  const fields = { storageLimitValue: { value: '' }, storageLimitUnit: { value: 'GB' } };
  const root = {
    __ehplusDirectoryAuthorizationModal: { hidden: true },
    addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
    querySelector(selector) { return fields[selector.match(/data-setting="(\w+)"/)?.[1]]; }
  };
  const messages = [];
  const summaries = [];
  const noop = () => {};
  const state = {
    settings: { storageMode: 'directory', directoryLabel: 'cache', storageLimitValue: 2, storageLimitUnit: 'GB' },
    runtime: { directoryAuthorizationRequired: true, directoryAuthorizationIncident: 1 }
  };
  root.__ehplusState = structuredClone(state);
  const api = functions(content, ['bindPanelActions', 'queueApplyDrawerSettings', 'applyDrawerSettings',
    'handleStorageLimitEdit', 'syncStorageLimitControls', 'drawerValue', 'setValue', 'setSelect', 'renderDirectoryAuthorizationReminder'], {
    chrome: { runtime: { async sendMessage(message) {
      messages.push(structuredClone(message));
      Object.assign(state.settings, message.settings);
      return { ok: true, state: structuredClone(state) };
    } } },
    window: {}, clearTimeout, setTimeout, t: (_, key) => key,
    validateCleanup: noop, syncDrawerSettingsToQuick: noop, renderMatrix: noop, setDrawerStatus: noop,
    flashStatus: noop, renderStorageAddress: noop, syncReaderCacheFirstSetting: noop, syncBuiltInAutoPagerFromState: noop,
    readDrawerSettings: () => ({ ...state.settings }),
    renderPanel: (...args) => api.renderDirectoryAuthorizationReminder(...args),
    renderStorage: (_, result) => summaries.push([result.settings.storageLimitValue, result.settings.storageLimitUnit])
  });
  api.bindPanelActions(root);
  async function edit(setting, value, types = ['input', 'change']) {
    fields[setting].value = value;
    const target = { dataset: { setting }, closest: selector => selector === '[data-setting]' ? target : null };
    for (const type of types) {
      for (const listener of listeners[type]) listener({ target, type });
    }
    await wait(0);
  }
  await edit('storageLimitValue', '');
  await edit('storageLimitValue', '8');
  await edit('storageLimitUnit', 'MB');
  await wait(300);
  assert.equal(root.__ehplusDirectoryAuthorizationModal.hidden, true);
  assert.deepEqual(messages, ['GB', 'MB'].map(storageLimitUnit => ({
    type: 'EHPLUS_UPDATE_SETTINGS', settings: { storageLimitValue: 8, storageLimitUnit }
  })));
  assert.deepEqual(summaries, [[8, 'GB'], [8, 'MB']]);
  await edit('storageLimitValue', '12', ['input']);
  await edit('storageLimitValue', '128', ['input']);
  await wait(300);
  await edit('storageLimitValue', '128', ['change']);
  assert.equal(messages.length, 3);
  assert.deepEqual(summaries.at(-1), [128, 'MB']);
});

test('a stale directory snapshot cannot undo a local allocation on reauthorization or during migration', async () => {
  const settings = { storageMode: 'directory', directoryLabel: 'cache', storageLimitValue: 8192, storageLimitUnit: 'MB' };
  const snapshot = { settings: { storageLimitValue: 2, storageLimitUnit: 'GB', preloadAhead: 12 } };
  const api = functions(sw, ['restoreRuntimeFromDirectorySnapshot'], {
    stateUpdateChain: Promise.resolve(), getState: async () => ({ settings }),
    applyDirectoryDataSnapshot, mergeDirectoryLogs, normalizeState: state => state,
    ensureLogMemoryLoaded: async () => {}, logMemory: { logs: [] }, logFlushTimer: 0,
    trimLogs: logs => logs, estimateLogBytes: () => 0, LOGS_KEY: 'logs',
    chrome: { storage: { local: { set: async () => {} } } }, writeRuntimeState: async () => {}
  });
  async function recover(options) {
    const { state } = await api.restoreRuntimeFromDirectorySnapshot(snapshot, options);
    assert.equal(state.settings.preloadAhead, 12);
    return [state.settings.storageLimitValue, state.settings.storageLimitUnit];
  }
  assert.deepEqual(await recover({ sameDirectory: true }), [8192, 'MB']);
  assert.deepEqual(await recover({ sameDirectory: false, beforeSettings: settings }), [2, 'GB']);
  assert.deepEqual(await recover({ sameDirectory: false, beforeSettings: snapshot.settings }), [8192, 'MB']);
});

test('matrix uses only current gallery and applies the configured offset', () => {
  const location = { href: page(5) };
  const api = functions(content, ['matrixStates','exactReaderMatrixStates','pushMatrixStates','matrixCellState',
    'parseReaderPage','galleryGidFromUrl'], { location, URL, window: {} });
  const state = { settings: {}, storage: { imageRecords: 6, readerRecords: [{ gid: '602', pageNo: 5, hasImage: true }] } };
  const first = () => api.matrixStates(state, 6, location.href)[0];
  assert.equal(first().state, 'prefetch');
  state.settings.pageOffset = 3;
  state.storage.readerRecords.push({ gid: '601', pageNo: 8, hasImage: true });
  assert.equal(first().actualPage, 8);
  assert.equal(first().state, 'cached');
  location.href = 'https://e-hentai.org/g/600/token/';
  assert.notEqual(first().state, 'cached');
});

test('gallery cleanup preserves other galleries, shared images and pinned images', () => {
  const records = [
    { pageKey: '1:1', imageBytes: 8, source: 'reader-preload', viewedAt: 5 },
    { pageKey: '1:2', imageBytes: 9, source: 'gallery-preload' },
    { pageKey: '2:1', canonicalPageKey: '1:2' },
    { pageKey: 'history:1', recordKind: 'history' }
  ];
  const [a,b] = gallerySummaries(records);
  assert.deepEqual([a.bytes,a.preloaded,a.viewed,a.unusedBytes,b.shared,b.bytes],[17,2,1,9,1,0]);
  assert.deepEqual(clearableImages(records, '1', []), [records[0]]);
  assert.deepEqual(clearableImages(records, '1', ['1']), []);
  const settings = { pinnedGalleryIds: ['1'] };
  const protectedRows = planImageCacheLimitCleanup(records, { maxImageBytes: 1, protection: protectionSettings(settings) });
  assert.equal(protectedRows.records.length, 0);
  const plan = planRuntimeCleanup({ records, settings, request: { scope: 'images', mode: 'all' } });
  assert.equal(plan.images.count, 0);
});

test('cache benefit keeps traffic, latency and miss classes independent of visit metrics', () => {
  let stats = cacheBenefit({ readerReads: 3 }, { hit: true, delivery: { url: 'blob:x' }, bytes: 2048, timing: { totalMs: 15 } });
  stats = cacheBenefit(stats, { hit: false, reason: 'not-found' });
  stats = cacheBenefit(stats, { hit: false, reason: 'not-deliverable' });
  stats = cacheBenefit(stats, { hit: false, timing: { indexReadError: 'store-timeout' } });
  assert.deepEqual(stats.benefit, { bytes: 2048, samples: 1, elapsed: 15, absent: 1, unavailable: 1, timeout: 1 });
  assert.equal(stats.readerReads, 3);
});
