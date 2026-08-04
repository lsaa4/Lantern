# Lantern portable packaging orchestrator.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\package.ps1 [-SkipRuntimeFetch]
#
# Produces: dist\lantern-portable-win-v<VERSION>.zip

[CmdletBinding()]
param(
    [switch]$SkipRuntimeFetch,
    [switch]$SkipRebuild
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

# ── Version ─────────────────────────────────────────────────────────────
$VersionFile = Join-Path $Root 'VERSION'
if (-not (Test-Path $VersionFile)) { throw "VERSION file not found at $VersionFile" }
$Version = (Get-Content $VersionFile -Raw).Trim()
if (-not $Version) { throw "VERSION file is empty" }
Write-Host "=== Lantern Portable Packaging v$Version ===" -ForegroundColor Cyan

# ── Tools ───────────────────────────────────────────────────────────────
function Resolve-Exe($name, $paths) {
    $c = Get-Command $name -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    foreach ($p in $paths) { if (Test-Path $p) { return $p } }
    throw "$name not found"
}
$Npm  = Resolve-Exe 'npm.cmd' @()
$Node = Resolve-Exe 'node.exe' @()
$Go   = Resolve-Exe 'go.exe' @("$env:ProgramFiles\Go\bin\go.exe", "${env:ProgramFiles(x86)}\Go\bin\go.exe")

# ── 1. Runtime (node.exe / ffmpeg / python embed) ───────────────────────
$RuntimeReady = (Test-Path "$Root\runtime\node.exe") -and (Test-Path "$Root\runtime\ffmpeg\ffmpeg.exe") -and (Test-Path "$Root\runtime\python\python.exe")
if ($RuntimeReady) {
    Write-Host "[1/6] runtime present, skip fetch" -ForegroundColor DarkGray
} elseif ($SkipRuntimeFetch) {
    throw "runtime missing and -SkipRuntimeFetch was set"
} else {
    Write-Host "[1/6] fetching runtime ..." -ForegroundColor Green
    & (Join-Path $PSScriptRoot 'fetch-runtime.ps1')
    if ($LASTEXITCODE -ne 0) { throw "fetch-runtime.ps1 failed" }
}

# ── 2. Backend dependencies ─────────────────────────────────────────────
if ($SkipRebuild -and (Test-Path (Join-Path $Root 'backend\node_modules'))) {
    Write-Host "[2/6] backend node_modules present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    Write-Host "[2/6] backend npm ci ..." -ForegroundColor Green
    Push-Location (Join-Path $Root 'backend')
    try {
        & $Npm ci --no-audit --no-fund 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "backend npm ci failed" }
    } finally { Pop-Location }
}

# ── 3. Frontend build ───────────────────────────────────────────────────
if ($SkipRebuild -and (Test-Path (Join-Path $Root 'frontend\dist\index.html'))) {
    Write-Host "[3/6] frontend dist present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    Write-Host "[3/6] frontend build ..." -ForegroundColor Green
    Push-Location (Join-Path $Root 'frontend')
    try {
        & $Npm ci --no-audit --no-fund 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "frontend npm ci failed" }
        & $Npm run build 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "frontend build failed" }
    } finally { Pop-Location }
}

# ── 4. Go scanner ───────────────────────────────────────────────────────
if ($SkipRebuild -and (Test-Path (Join-Path $Root 'backend\bin\scanner.exe'))) {
    Write-Host "[4/6] scanner.exe present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    Write-Host "[4/6] Go scanner build ..." -ForegroundColor Green
    $env:GOPROXY = 'https://goproxy.cn,direct'
    $env:CGO_ENABLED = '0'
    $ScannerDir = Join-Path $Root 'scanner'
    $BinDir = Join-Path $Root 'backend\bin'
    if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Path $BinDir -Force | Out-Null }
    Push-Location $ScannerDir
    try {
        & $Go mod tidy 2>&1 | Out-Null
        & $Go build -ldflags "-s -w" -o scanner.exe . 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "go build failed" }
        Copy-Item (Join-Path $ScannerDir 'scanner.exe') (Join-Path $BinDir 'scanner.exe') -Force
    } finally { Pop-Location }
}

# ── 5. Assemble staging ─────────────────────────────────────────────────
Write-Host "[5/6] assemble staging ..." -ForegroundColor Green
$DistDir   = Join-Path $Root 'dist'
$StageDir  = Join-Path $DistDir 'lantern-portable-win'
$ZipName   = "lantern-portable-win-v$Version.zip"
$ZipPath   = Join-Path $DistDir $ZipName

if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
if (Test-Path $ZipPath)  { Remove-Item -Force $ZipPath }
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

function Copy-Tree($src, $dest) {
    robocopy $src $dest /E /NFL /NDL /NJH /NJS /NP /MIR | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy failed for $src -> $dest (exit code $LASTEXITCODE)"
    }
}

# backend/src
Copy-Tree (Join-Path $Root 'backend\src')            (Join-Path $StageDir 'backend\src')
# backend/node_modules
Copy-Tree (Join-Path $Root 'backend\node_modules')   (Join-Path $StageDir 'backend\node_modules')
# backend/bin (scanner.exe)
Copy-Tree (Join-Path $Root 'backend\bin')            (Join-Path $StageDir 'backend\bin')
# backend/scripts (advanced_scan.py / network_diag.py 等，Python 扫描与诊断依赖)
Copy-Tree (Join-Path $Root 'backend\scripts')        (Join-Path $StageDir 'backend\scripts')
# backend/package.json
Copy-Item (Join-Path $Root 'backend\package.json')   (Join-Path $StageDir 'backend\package.json') -Force
# frontend/dist
Copy-Tree (Join-Path $Root 'frontend\dist')          (Join-Path $StageDir 'frontend\dist')
# runtime
Copy-Tree (Join-Path $Root 'runtime')                (Join-Path $StageDir 'runtime')
# top-level files
Copy-Item (Join-Path $Root 'start.bat')              $StageDir -Force
Copy-Item (Join-Path $Root 'banner.txt')             $StageDir -Force
Copy-Item (Join-Path $Root 'README.md')              $StageDir -Force
Copy-Item (Join-Path $Root 'LICENSE')                $StageDir -Force
Copy-Item (Join-Path $Root 'VERSION')                $StageDir -Force
Copy-Item (Join-Path $Root 'mikan_scanner.py')       $StageDir -Force

# Write a portable README note
$Note = @"
Lantern v$Version - Portable Edition (Windows)
==============================================

1. Double-click start.bat
2. Wait for the server to start, a line like:
     [auth] Login key: xxxxxxxx
   will be printed in the console.
3. Open http://localhost:5173 and paste the key to log in.

Requirements: none. Node.js, ffmpeg and Python are bundled.
Optional: install Nmap for richer OS fingerprinting.
"@
Set-Content -Path (Join-Path $StageDir 'PORTABLE.txt') -Value $Note -Encoding UTF8

# ── 6. Zip ──────────────────────────────────────────────────────────────
Write-Host "[6/6] zipping -> $ZipName ..." -ForegroundColor Green
Compress-Archive -Path (Join-Path $StageDir '*') -DestinationPath $ZipPath -CompressionLevel Optimal -Force

# Cleanup staging
Remove-Item -Recurse -Force $StageDir -ErrorAction SilentlyContinue

$sz = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Write-Host ""
Write-Host "Done: $ZipPath ($sz MB)" -ForegroundColor Cyan
Write-Host "SHA256: $((Get-FileHash $ZipPath -Algorithm SHA256).Hash)" -ForegroundColor DarkGray
