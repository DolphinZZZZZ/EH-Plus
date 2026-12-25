import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildWithVersion } from './build-version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = join(root, 'extension');
const iconDir = join(extensionDir, 'icons');
const packageName = 'EH-Plus';
const distDir = join(root, 'dist', packageName);
const zipPath = join(root, 'dist', packageName + '.zip');

await mkdir(iconDir, { recursive: true });
const iconGeneration = spawnSync('pwsh', [
  '-NoProfile',
  '-File',
  join(root, 'scripts', 'generate-icons.ps1')
], {
  cwd: root,
  stdio: 'inherit'
});
if (iconGeneration.status !== 0) {
  process.exit(iconGeneration.status ?? 1);
}

await buildWithVersion(root, async () => {
  const test = spawnSync(process.execPath, ['--test'], {
    cwd: root,
    stdio: 'inherit'
  });
  if (test.status !== 0) {
    throw test.error ?? new Error('Extension tests failed');
  }

  await rm(distDir, { recursive: true, force: true });
  await cp(extensionDir, distDir, { recursive: true });
  await cp(join(root, 'shared'), join(distDir, 'shared'), { recursive: true });

  // manifest 只引用 icons/icon-16/32/48/128。正式 1024 母版保留在源码中，
  // 本地候选/预览图不纳入 Git，三者均不进入运行包。
  const excludedDesignAssets = [
    join(distDir, 'icons', 'candidates'),
    join(distDir, 'icons', 'icon-1024.png'),
    join(distDir, 'icons', 'icon-applied-preview.png')
  ];
  for (const excluded of excludedDesignAssets) {
    await rm(excluded, { recursive: true, force: true });
  }

  const serviceWorkerPath = join(distDir, 'service-worker.js');
  let serviceWorkerSource = await readFile(serviceWorkerPath, 'utf8');
  serviceWorkerSource = serviceWorkerSource.replaceAll('../shared/', './shared/');
  await writeFile(serviceWorkerPath, serviceWorkerSource);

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
    throw archive.error ?? new Error('Extension ZIP creation failed');
  }

  console.log(`Built extension directory: ${distDir}`);
  console.log(`Created release ZIP: ${zipPath}`);
});
