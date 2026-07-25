import { recordHasStoredImage } from './cleanup.js';

const STORAGE_BYTE_SUMMARY_FIELDS = new Set([
  'totalBytes',
  'imageBytes',
  'logBytes',
  'otherBytes',
  'usageBytes',
  'quotaBytes'
]);

export function computeRecordMetadataBytes(records = []) {
  return (Array.isArray(records) ? records : [])
    .reduce((total, record) => total + serializedByteLength(recordMetadataOnly(record)), 0);
}

export function computeRuntimeStateOtherBytes(state = {}) {
  if (!state || typeof state !== 'object') return 0;
  const { logs: _logs, storage: rawStorage, ...rest } = state;
  const storage = Object.fromEntries(Object.entries(rawStorage ?? {})
    .filter(([key]) => !STORAGE_BYTE_SUMMARY_FIELDS.has(key)));
  return serializedByteLength({ ...rest, storage });
}

export function computeOtherStorageBytes({
  records = [],
  state = {},
  recordMetadataBytes = null
} = {}) {
  const measuredRecordBytes = Number(recordMetadataBytes);
  const hasMeasuredRecordBytes = recordMetadataBytes !== null
    && recordMetadataBytes !== undefined
    && Number.isFinite(measuredRecordBytes)
    && measuredRecordBytes >= 0;
  const recordsBytes = hasMeasuredRecordBytes
    ? measuredRecordBytes
    : computeRecordMetadataBytes(records);
  return recordsBytes + computeRuntimeStateOtherBytes(state);
}

export function computeImageStorageBudget({ allocatedBytes, logBytes = 0, otherBytes = 0 } = {}) {
  const allocated = Number(allocatedBytes);
  if (!Number.isFinite(allocated)) return null;
  return Math.max(0, allocated - positiveBytes(logBytes) - positiveBytes(otherBytes));
}

export function serializedByteLength(value) {
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== 'string') return 0;
    return new TextEncoder().encode(serialized).byteLength;
  } catch {
    return 0;
  }
}

function recordMetadataOnly(record) {
  if (!record || typeof record !== 'object') return record;
  if (!recordHasStoredImage(record) && !hasImageDataUrl(record.dataUrl)) return record;
  const { imageBlob: _imageBlob, dataUrl: _dataUrl, ...metadata } = record;
  return metadata;
}

function hasImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\//i.test(value);
}

function positiveBytes(value) {
  const bytes = Number(value);
  return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}
