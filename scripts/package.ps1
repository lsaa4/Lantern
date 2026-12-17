# Lantern portable packaging orchestrator (Windows).
# Usage: powershell -ExecutionPolicy Bypass -File scripts\package.ps1 [-SkipRuntimeFetch] [-SkipRebuild]
#
# Produces: dist\lantern-portable-win-v<VERSION>.zip

[CmdletBinding()]
param(
    [switch]$SkipRuntimeFetch,
    [switch]$SkipRebuild
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

# ── Version ─────────────────────────────────────────────────────────────
$VersionFile = Join-Path $Root 'VERSION'
if (-not (Test-Path $VersionFile)) { throw "VERSION file not found at $VersionFile" }
$Version = (Get-Content $VersionFile -Raw).Trim()
if (-not $Version) { throw "VERSION file is empty" }
Write-Host "=== Lantern Portable Packaging v$Version ===" -ForegroundColor Cyan

function Resolve-Exe($name, $paths) {
    $c = Get-Command $name -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    foreach ($p in $paths) { if ($p -and (Test-Path $p)) { return $p } }
    throw "$name not found"
}

function Invoke-Native($exe, [string[]]$argList, $label) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $exe @argList
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($code -ne 0) { throw "$label failed (exit code $code)" }
}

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
    $Npm = Resolve-Exe 'npm.cmd' @()
    Write-Host "[2/6] backend npm ci ..." -ForegroundColor Green
    Push-Location (Join-Path $Root 'backend')
    try {
        Invoke-Native $Npm @('ci', '--omit=dev', '--no-audit', '--no-fund') 'backend npm ci'
    } finally { Pop-Location }
}

# ── 3. Frontend build ───────────────────────────────────────────────────
if ($SkipRebuild -and (Test-Path (Join-Path $Root 'frontend\dist\index.html'))) {
    Write-Host "[3/6] frontend dist present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    $Npm = Resolve-Exe 'npm.cmd' @()
    Write-Host "[3/6] frontend build ..." -ForegroundColor Green
    Push-Location (Join-Path $Root 'frontend')
    try {
        Invoke-Native $Npm @('ci', '--no-audit', '--no-fund') 'frontend npm ci'
        Invoke-Native $Npm @('run', 'build') 'frontend build'
    } finally { Pop-Location }
}

# ── 4. Go scanner (Windows amd64) ───────────────────────────────────────
if ($SkipRebuild -and (Test-Path (Join-Path $Root 'backend\bin\scanner.exe'))) {
    Write-Host "[4/6] scanner.exe present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    $Go = Resolve-Exe 'go.exe' @($env:GO_EXE, "$env:ProgramFiles\Go\bin\go.exe", "${env:ProgramFiles(x86)}\Go\bin\go.exe")
    Write-Host "[4/6] Go scanner build ..." -ForegroundColor Green
    $env:GOPROXY = 'https://goproxy.cn,direct'
    $env:CGO_ENABLED = '0'
    $env:GOOS = 'windows'
    $env:GOARCH = 'amd64'
    $ScannerDir = Join-Path $Root 'scanner'
    $BinDir = Join-Path $Root 'backend\bin'
    if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Path $BinDir -Force | Out-Null }
    Push-Location $ScannerDir
    try {
        Invoke-Native $Go @('mod', 'tidy') 'go mod tidy'
        Invoke-Native $Go @('build', '-buildvcs=false', '-ldflags', '-s -w', '-o', 'scanner.exe', '.') 'go build'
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
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        robocopy $src $dest /E /NFL /NDL /NJH /NJS /NP /MIR /XD __pycache__ | Out-Null
        $rc = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($rc -ge 8) {
        throw "robocopy failed for $src -> $dest (exit code $rc)"
    }
}

Copy-Tree (Join-Path $Root 'backend\src')            (Join-Path $StageDir 'backend\src')
Copy-Tree (Join-Path $Root 'backend\node_modules')   (Join-Path $StageDir 'backend\node_modules')
New-Item -ItemType Directory -Path (Join-Path $StageDir 'backend\bin') -Force | Out-Null
Copy-Item (Join-Path $Root 'backend\bin\scanner.exe') (Join-Path $StageDir 'backend\bin\scanner.exe') -Force
Copy-Tree (Join-Path $Root 'backend\scripts')        (Join-Path $StageDir 'backend\scripts')
Copy-Item (Join-Path $Root 'backend\package.json')   (Join-Path $StageDir 'backend\package.json') -Force
Copy-Tree (Join-Path $Root 'frontend\dist')          (Join-Path $StageDir 'frontend\dist')
Copy-Tree (Join-Path $Root 'runtime')                (Join-Path $StageDir 'runtime')
Copy-Item (Join-Path $Root 'start.bat')              $StageDir -Force
Copy-Item (Join-Path $Root 'banner.txt')             $StageDir -Force
Copy-Item (Join-Path $Root 'README.md')              $StageDir -Force
Copy-Item (Join-Path $Root 'LICENSE')                $StageDir -Force
Copy-Item (Join-Path $Root 'VERSION')                $StageDir -Force
Copy-Item (Join-Path $Root 'mikan_scanner.py')       $StageDir -Force

$Note = @"
Lantern v$Version - Portable Edition (Windows)
==============================================

1. Double-click start.bat
2. Wait for the server to start. Two keys will be printed in the console:
     Login key:   xxxxxxxx (for Web UI login)
     Storage key: ST-xxxxx (for Local File Browser & Web Terminal)
3. Open http://localhost:5173 and paste the Login key to log in.

Requirements: none. Node.js, ffmpeg and Python are bundled.
Optional: install Nmap for richer OS fingerprinting.
"@
Set-Content -Path (Join-Path $StageDir 'PORTABLE.txt') -Value $Note -Encoding UTF8

# ── 6. Zip ──────────────────────────────────────────────────────────────
Write-Host "[6/6] zipping -> $ZipName ..." -ForegroundColor Green
Compress-Archive -Path (Join-Path $StageDir '*') -DestinationPath $ZipPath -CompressionLevel Optimal -Force

Remove-Item -Recurse -Force $StageDir -ErrorAction SilentlyContinue

$sz = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Write-Host ""
Write-Host "Done: $ZipPath ($sz MB)" -ForegroundColor Cyan
Write-Host "SHA256: $((Get-FileHash $ZipPath -Algorithm SHA256).Hash)" -ForegroundColor DarkGray
