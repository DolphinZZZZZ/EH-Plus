import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packageName = 'EH-Plus';
const distDir = join(root, 'dist', packageName);
const downloadsRoot = join(process.env.USERPROFILE || '', 'Downloads');
const downloadsDir = join(downloadsRoot, packageName);
const zipPath = join(downloadsRoot, `${packageName}.zip`);

function runNode(scriptPath) {
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: root,
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    throw new Error(`Command failed: node ${scriptPath}`);
  }
}

function resetDir(path) {
  if (existsSync(path)) {
    rmSync(path, { recursive: true, force: true });
  }
  mkdirSync(path, { recursive: true });
}

function copyTree(source, destination) {
  cpSync(source, destination, { recursive: true, force: true });
}

runNode(join(root, 'scripts', 'generate-icons.mjs'));

resetDir(distDir);
copyTree(join(root, 'extension'), distDir);
copyTree(join(root, 'shared'), join(distDir, 'shared'));

const excludedDesignAssets = [
  join(distDir, 'icons', 'candidates'),
  join(distDir, 'icons', 'icon-1024.png'),
  join(distDir, 'icons', 'icon-applied-preview.png')
];
for (const excluded of excludedDesignAssets) {
  rmSync(excluded, { recursive: true, force: true });
}

const serviceWorkerPath = join(distDir, 'service-worker.js');
const serviceWorkerSource = readFileSync(serviceWorkerPath, 'utf8').replaceAll('../shared/', './shared/');
writeFileSync(serviceWorkerPath, serviceWorkerSource, 'utf8');

resetDir(downloadsDir);
copyTree(distDir, downloadsDir);

if (existsSync(zipPath)) {
  rmSync(zipPath, { force: true });
}
const archive = spawnSync('pwsh', [
  '-NoProfile',
  '-Command',
  "$ErrorActionPreference = 'Stop'; $items = Get-ChildItem -LiteralPath $env:EHPLUS_ZIP_SOURCE | Select-Object -ExpandProperty FullName; Compress-Archive -LiteralPath $items -DestinationPath $env:EHPLUS_ZIP_TARGET -Force"
], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    EHPLUS_ZIP_SOURCE: distDir,
    EHPLUS_ZIP_TARGET: zipPath
  }
});
if (archive.status !== 0) {
  throw new Error(`Release ZIP creation failed with exit code ${archive.status}`);
}

console.log(`Built extension directory: ${distDir}`);
console.log(`Copied unpacked extension to: ${downloadsDir}`);
console.log(`Created release ZIP: ${zipPath}`);
