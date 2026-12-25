import { recordHasStoredImage } from './cleanup.js';

// These summaries contain page numbers, never image bodies.
export function gallerySummaries(records, pins = []) {
  const byKey = new Map(records.map(record => [record.pageKey, record]));
  const groups = new Map();
  for (const row of records) {
    const match = /^(\d+):(\d+)$/.exec(row.pageKey);
    if (!match) continue;
    const gid = match[1];
    const image = row.canonicalPageKey ? byKey.get(row.canonicalPageKey) : row;
    const group = groups.get(gid) ?? {
      gid, title: row.title || row.originalTitle || gid, cached: [], bytes: 0, lastAccess: 0,
      pinned: pins.includes(gid), shared: 0, preloaded: 0, viewed: 0, unusedBytes: 0
    };
    group.lastAccess = Math.max(group.lastAccess, Number(row.lastAccess || row.updatedAt) || 0);
    if (image && recordHasStoredImage(image)) {
      group.cached.push(Number(match[2]));
      if (row.canonicalPageKey) group.shared++;
      else group.bytes += Number(row.imageBytes) || 0;
      if (['reader-preload', 'gallery-preload'].includes(row.source)) {
        group.preloaded++;
        if (row.viewedAt) group.viewed++;
        else group.unusedBytes += Number(row.imageBytes) || 0;
      }
    }
    groups.set(gid, group);
  }
  for (const group of groups.values()) group.cached.sort((a, b) => a - b);
  return [...groups.values()];
}

export function clearableImages(records, gid, pins) {
  // A canonical image may also be in use by another gallery.
  const shared = new Set(records.filter(item => item.canonicalPageKey &&
    !item.pageKey.startsWith(gid + ':')).map(item => item.canonicalPageKey));
  return records.filter(row => row.pageKey?.startsWith(gid + ':') &&
    !row.canonicalPageKey && !pins.includes(gid) && !shared.has(row.pageKey) &&
    recordHasStoredImage(row));
}

export function cacheBenefit(stats, response) {
  const benefit = { ...stats.benefit };
  if (response.hit && response.delivery?.url) {
    benefit.bytes = (benefit.bytes || 0) + (Number(response.bytes) || 0);
    if (Number.isFinite(response.timing?.totalMs)) {
      benefit.samples = (benefit.samples || 0) + 1;
      benefit.elapsed = (benefit.elapsed || 0) + response.timing.totalMs;
    }
  } else if (!response.hit) {
    const reason = response.timing?.indexReadError?.includes('timeout') ? 'timeout'
      : response.reason === 'not-found' ? 'absent'
      : response.reason === 'not-deliverable' ? 'unavailable' : 'other';
    benefit[reason] = (benefit[reason] || 0) + 1;
  }
  return { ...stats, benefit };
}
