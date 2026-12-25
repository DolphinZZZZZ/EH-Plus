import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compareVersions } from '../shared/release-update.js';

export function nextBuildVersion(current, previous, sha256) {
  if (previous && (compareVersions(current, previous.version) > 0 || previous.sha256 === sha256)) {
    return current;
  }
  const [major, minor, patch] = (previous?.version ?? current).split('.').map(Number);
  return [major, minor, patch + 1].join('.');
}

// Compare project inputs, independent of dist, timestamps and Git checkout line endings.
async function sourceHash(root) {
  const files = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE.md'];
  async function collect(dir) {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      const path = dir + '/' + entry.name;
      if (path === 'extension/icons/candidates' || path === 'extension/icons/icon-applied-preview.png') continue;
      if (entry.isDirectory()) await collect(path);
      if (entry.isFile()) files.push(path);
    }
  }
  for (const dir of ['extension', 'shared', 'scripts', 'tests', 'fixtures', 'docs']) await collect(dir);
  const hash = createHash('sha256');
  for (const path of files.sort()) {
    const bytes = await readFile(join(root, path));
    const data = bytes.includes(0) ? bytes : bytes.toString('utf8').replaceAll('\r\n', '\n');
    hash.update(path + '\0').update(createHash('sha256').update(data).digest());
  }
  return hash.digest('hex');
}

export async function buildWithVersion(root, build) {
  const record = join(root, 'build-version.json');
  const previous = await readFile(record, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const current = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
  const initialHash = await sourceHash(root);
  const version = nextBuildVersion(current, previous, initialHash);
  if (!/^\d+\.\d+\.\d+$/.test(version) || version.split('.').some(part => Number(part) > 65535 || String(Number(part)) !== part)) {
    throw new Error('Invalid Chrome extension version ' + version);
  }
  const originals = new Map();
  async function update(path, pattern) {
    const file = join(root, path);
    const original = await readFile(file, 'utf8');
    const next = original.replace(pattern, (_, prefix) => prefix + version);
    if (next === original) return;
    originals.set(file, original);
    await writeFile(file, next);
  }
  try {
    await update('package.json', /("version"\s*:\s*"|"description"\s*:\s*"Official )\d+\.\d+\.\d+/g);
    await update('extension/manifest.json', /("version"\s*:\s*")\d+\.\d+\.\d+/);
    await update('extension/content-script.js', /(getManifest\?\.\(\)\.version \?\? ')\d+\.\d+\.\d+/g);
    await update('extension/popup.html', /(data-i18n="mode">)\d+\.\d+\.\d+/);
    await update('extension/README.md', /(Manifest V3 )\d+\.\d+\.\d+/);
    const sha256 = originals.size ? await sourceHash(root) : initialHash;
    console.log('EH-Plus version ' + version);
    await build();
    if (previous?.sha256 !== sha256 || previous?.version !== version) {
      await writeFile(record, JSON.stringify({ version, sha256 }, null, 2) + '\n');
    }
  } catch (error) {
    for (const [file, original] of originals) await writeFile(file, original);
    throw error;
  }
}
