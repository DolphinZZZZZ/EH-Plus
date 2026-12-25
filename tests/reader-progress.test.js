import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { summarizePreloadRecords } from '../extension/preload-engine.js';

const source = name => readFile(new URL('../extension/' + name, import.meta.url), 'utf8');

test('reader progress loads before the visibility tracker and includes only observed read flags', async () => {
  const manifest = JSON.parse(await source('manifest.json'));
  const scripts = manifest.content_scripts.find(row => row.js.includes('reading-tools.js')).js;
  assert.ok(scripts.includes('reader-progress.js'));
  assert.ok(scripts.indexOf('reader-progress.js') < scripts.indexOf('reading-tools.js'));
  const { readerRecords } = summarizePreloadRecords([
    { pageKey: '99:1', viewedAt: 10 }, { pageKey: '99:2', hasImageBlob: true }
  ]);
  assert.equal(readerRecords[0].viewed, true);
  assert.equal(readerRecords[1].viewed, undefined);
});

test('the scrubber previews without navigating, follows visible pages and cancels uncommitted jumps', async () => {
  const elements = new Map();
  const handlers = {};
  const go = [];
  const prefs = [];
  function element() {
    return {
      style: {}, clientWidth: 400, getBoundingClientRect: () => ({ left: 0, width: 400 }),
      addEventListener() {}, setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
      toggleAttribute(k, present) { this[k] = present; }, hasAttribute(k) { return !!this[k]; },
      get valueAsNumber() { return Number(this.value); }
    };
  }
  function find(query) {
    if (!elements.has(query)) elements.set(query, element());
    return elements.get(query);
  }
  const host = { ...element(), attachShadow: () => ({ querySelector: find, addEventListener() {} }) };
  const context = {
    STATE_KEY: 'state', setTimeout: () => 1, clearTimeout() {},
    window: { addEventListener(name, fn) { handlers[name] = fn; } },
    document: {
      getElementById: () => null, createElement: () => host, body: { append() {} },
      querySelectorAll: () => [], querySelector: () => null, addEventListener() {}
    },
    chrome: { storage: { local: { get: async () => ({}), set: async value => prefs.push(value) } } }
  };
  vm.runInNewContext(await source('reader-progress.js'), context);
  const progress = context.installReaderProgress({
    gid: '99', initial: 1, total: 40, label: zh => zh, go: async n => go.push(n)
  });
  await Promise.resolve();
  const slider = find('input');
  progress.visible(18);
  assert.equal(find('.percent').textContent, '45%');
  slider.onpointerdown();
  slider.value = '30';
  slider.oninput();
  progress.visible(19);
  assert.equal(find('strong').textContent, 'P30');
  handlers.pointercancel();
  assert.equal(slider.value, '19');
  assert.deepEqual(go, []);
  slider.value = '40';
  slider.oninput();
  await slider.onchange();
  assert.deepEqual(go, [40]);
  progress.visible(40);
  assert.equal(find('.percent').textContent, '100%');
  find('.pin').onclick();
  find('.dock').onclick();
  assert.equal(prefs.at(-1).ehplus_progress_bar.fixed, true);
  assert.equal(prefs.at(-1).ehplus_progress_bar.top, true);
});
