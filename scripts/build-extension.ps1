$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'build-all.mjs')
if ($LASTEXITCODE -ne 0) { throw "EH-Plus build failed ($LASTEXITCODE)" }
