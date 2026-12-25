const FIXED_RELEASE_ZIP_PATTERN = /^EH-Plus\.zip$/i;
const LEGACY_FIXED_RELEASE_ZIP_PATTERN = /^EH(?:\uFF0B|\+|\.*)\.zip$/i;
const LEGACY_VERSIONED_RELEASE_ZIP_PATTERN = /^(?:EH(?:\uFF0B|\+|\.*)?|EH_Page_Enhancer)-?extension-v\d+(?:\.\d+){1,3}\.zip$/i;
const OFFICIAL_RELEASE_DOWNLOAD_PATH = /^\/DolphinZZZZZ\/EH-Plus\/releases\/download\/[^/]+\/[^/]+$/i;

export function normalizeVersion(value) {
  return String(value).trim().replace(/^v/i, '');
}

export function compareVersions(a, b) {
  const left = normalizeVersion(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const right = normalizeVersion(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(left.length, right.length);

  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }

  return 0;
}

export function reconcileCachedUpdateCheck(result, currentVersion) {
  if (!result || typeof result !== 'object') return null;

  const normalizedCurrentVersion = normalizeVersion(currentVersion);
  const normalizedLatestVersion = normalizeVersion(result.latestVersion ?? '');
  return {
    ...result,
    currentVersion: normalizedCurrentVersion,
    latestVersion: normalizedLatestVersion || null,
    updateAvailable: result.ok === true
      && Boolean(normalizedLatestVersion)
      && compareVersions(normalizedLatestVersion, normalizedCurrentVersion) > 0
  };
}

export function selectReleaseAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const findDownload = (pattern) => assets.find((asset) => {
    const url = String(asset?.browser_download_url ?? '');
    return pattern.test(asset?.name ?? '') && isAllowedGithubDownloadUrl(url);
  })?.browser_download_url ?? null;

  return findDownload(FIXED_RELEASE_ZIP_PATTERN)
    ?? findDownload(LEGACY_FIXED_RELEASE_ZIP_PATTERN)
    ?? findDownload(LEGACY_VERSIONED_RELEASE_ZIP_PATTERN);
}

export function isAllowedGithubDownloadUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:'
      && parsed.hostname === 'github.com'
      && !parsed.username
      && !parsed.password
      && !parsed.search
      && !parsed.hash
      && OFFICIAL_RELEASE_DOWNLOAD_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isSelectedReleaseDownloadUrl(url, lastUpdateCheck) {
  const requestedUrl = String(url ?? '');
  const selectedUrl = String(lastUpdateCheck?.downloadUrl ?? '');
  return lastUpdateCheck?.ok === true
    && lastUpdateCheck?.updateAvailable === true
    && requestedUrl === selectedUrl
    && isAllowedGithubDownloadUrl(requestedUrl);
}
