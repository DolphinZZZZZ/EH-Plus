export function applyDirectoryDataSnapshot(currentState = {}, snapshot = {}, options = {}) {
  const storedState = plainObject(snapshot?.state) ?? {};
  const restored = mergeObjects(currentState, storedState);
  const storedSettings = plainObject(snapshot?.settings) ?? {};
  const storedStats = plainObject(snapshot?.stats) ?? {};
  const directoryLabel = String(options.directoryLabel ?? restored.settings?.directoryLabel ?? '').trim().slice(0, 260);

  restored.settings = {
    ...mergeObjects(currentState?.settings, storedState.settings),
    ...storedSettings,
    storageMode: 'directory',
    directoryCacheEnabled: true,
    directoryLabel
  };
  restored.stats = {
    ...mergeObjects(currentState?.stats, storedState.stats),
    ...storedStats
  };
  return restored;
}

export function mergeDirectoryLogs(currentLogs = [], storedLogs = []) {
  const seen = new Set();
  return [...storedLogs, ...currentLogs]
    .filter((log) => plainObject(log))
    .sort((left, right) => (Number(right.at) || 0) - (Number(left.at) || 0))
    .filter((log) => {
      const key = directoryLogKey(log);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function mergeObjects(currentValue, storedValue) {
  const current = plainObject(currentValue) ?? {};
  const stored = plainObject(storedValue) ?? {};
  const merged = { ...current };

  for (const [key, value] of Object.entries(stored)) {
    merged[key] = plainObject(value) && plainObject(current[key])
      ? mergeObjects(current[key], value)
      : value;
  }
  return merged;
}

function directoryLogKey(log) {
  const at = Number(log?.at) || 0;
  const requestId = String(log?.requestId ?? '');
  if (requestId) return `${at}:${requestId}`;
  return `${at}:${log?.event ?? ''}:${log?.action ?? ''}:${log?.message ?? ''}`;
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}
