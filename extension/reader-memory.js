// All stores for a single backend in this service worker share one short-lived
// working set. Raw store.get() must never return a synthesized data URL to writers.
const sessions = new WeakMap();
const MAX_CHARS = 16 * 1024 * 1024;
const MAX_PAGES = 24;

export function readerStore(base, scope) {
  let session = sessions.get(scope);
  if (!session) {
    session = { pages: new Map(), chars: 0, revision: 0, writes: Promise.resolve(), usage: null };
    sessions.set(scope, session);
  }
  const { pages } = session;
  function remove(key) {
    session.chars -= pages.get(key)?.dataUrl.length ?? 0;
    pages.delete(key);
  }
  function invalidate() {
    session.revision++;
    pages.clear();
    session.chars = 0;
    session.usage = null;
  }
  const store = {
    ...base, loadScope: scope, session,
    async readFast(key) {
      const entry = pages.get(key);
      if (!entry) return base.get(key);
      pages.delete(key);
      pages.set(key, entry);
      return entry;
    },
    async hydrate(record) {
      if (record?.dataUrl) return record;
      const revision = session.revision;
      const loaded = await base.hydrate(record);
      const size = loaded?.dataUrl?.length;
      if (revision !== session.revision || !size || size > MAX_CHARS || record.canonicalPageKey) return loaded;
      remove(record.pageKey);
      pages.set(record.pageKey, { ...loaded, imageBlob: null });
      session.chars += size;
      while (session.chars > MAX_CHARS || pages.size > MAX_PAGES) remove(pages.keys().next().value);
      return loaded;
    },
    async put(record, { touch = false } = {}) {
      const result = await base.put(record);
      if (!touch) {
        session.revision++;
        remove(record.pageKey);
      }
      // Reserve for changes made outside the serialized preload writer too.
      if (session.usage) {
        const { imageBlob, dataUrl, ...meta } = record;
        const overhead = 4096 + 8 * JSON.stringify(meta).length;
        session.usage.bytes += overhead + (touch ? 0 : Math.max(meta.imageBytes || 0, imageBlob?.size || 0, dataUrl?.length || 0));
        session.usage.changes++;
      }
      return result;
    }
  };
  for (const method of ['deleteMany', 'stripImages', 'clear']) {
    store[method] = async (...args) => {
      try {
        return await base[method](...args);
      } finally {
        invalidate();
      }
    };
  }
  return store;
}

// Only skip a full inventory well below the limit. Charge the full incoming
// size even for replacements, and reconcile on a timer or after a write burst.
export function hasBudgetHeadroom(usage, limit, logBytes, record) {
  if (!usage || !Number.isFinite(limit) || Date.now() - usage.at > 30000 || usage.changes >= 32) return false;
  const incoming = Math.max(record.imageBytes || 0, record.imageBlob?.size || 0, record.dataUrl?.length || 0);
  return usage.bytes + (logBytes || 0) + incoming + 4 * 1024 * 1024 < limit;
}
