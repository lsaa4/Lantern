# Lantern Linux / Docker deployment package builder.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\package-linux.ps1 [-SkipRebuild]
#
# Produces: dist\lantern-linux-docker-v<VERSION>.tar.gz

[CmdletBinding()]
param(
    [switch]$SkipRebuild
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

$VersionFile = Join-Path $Root 'VERSION'
if (-not (Test-Path $VersionFile)) { throw "VERSION file not found at $VersionFile" }
$Version = (Get-Content $VersionFile -Raw).Trim()
if (-not $Version) { throw "VERSION file is empty" }
Write-Host "=== Lantern Linux/Docker Packaging v$Version ===" -ForegroundColor Cyan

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

# ── 1. Frontend build ───────────────────────────────────────────────────
if ($SkipRebuild -and (Test-Path (Join-Path $Root 'frontend\dist\index.html'))) {
    Write-Host "[1/4] frontend dist present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    $Npm = Resolve-Exe 'npm.cmd' @()
    Write-Host "[1/4] frontend build ..." -ForegroundColor Green
    Push-Location (Join-Path $Root 'frontend')
    try {
        Invoke-Native $Npm @('ci', '--no-audit', '--no-fund') 'frontend npm ci'
        Invoke-Native $Npm @('run', 'build') 'frontend build'
    } finally { Pop-Location }
}

# ── 2. Go scanner cross-compile (linux/amd64) ───────────────────────────
$LinuxScanner = Join-Path $Root 'backend\bin\scanner'
if ($SkipRebuild -and (Test-Path $LinuxScanner)) {
    Write-Host "[2/4] Linux scanner binary present, skip (SkipRebuild)" -ForegroundColor DarkGray
} else {
    $Go = Resolve-Exe 'go.exe' @($env:GO_EXE, "$env:ProgramFiles\Go\bin\go.exe", "${env:ProgramFiles(x86)}\Go\bin\go.exe")
    Write-Host "[2/4] Go scanner cross-compile (linux/amd64) ..." -ForegroundColor Green
    $ScannerDir = Join-Path $Root 'scanner'
    $BinDir = Join-Path $Root 'backend\bin'
    if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Path $BinDir -Force | Out-Null }
    $prevGOOS = $env:GOOS
    $prevGOARCH = $env:GOARCH
    $prevCGO = $env:CGO_ENABLED
    $env:GOPROXY = 'https://goproxy.cn,direct'
    $env:CGO_ENABLED = '0'
    $env:GOOS = 'linux'
    $env:GOARCH = 'amd64'
    Push-Location $ScannerDir
    try {
        Invoke-Native $Go @('build', '-buildvcs=false', '-ldflags', '-s -w', '-o', $LinuxScanner, '.') 'go build linux/amd64'
    } finally {
        Pop-Location
        $env:GOOS = $prevGOOS
        $env:GOARCH = $prevGOARCH
        $env:CGO_ENABLED = $prevCGO
    }
}

# ── 3. Assemble staging ─────────────────────────────────────────────────
Write-Host "[3/4] assemble Linux/Docker staging ..." -ForegroundColor Green
$DistDir   = Join-Path $Root 'dist'
$StageName = 'lantern-linux-docker'
$StageDir  = Join-Path $DistDir $StageName
$TarName   = "lantern-linux-docker-v$Version.tar.gz"
$TarPath   = Join-Path $DistDir $TarName

if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
if (Test-Path $TarPath)  { Remove-Item -Force $TarPath }
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

function Copy-Tree($src, $dest, [string[]]$excludeDirs = @('__pycache__', 'node_modules')) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $args = @($src, $dest, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/MIR')
        if ($excludeDirs.Count -gt 0) {
            $args += '/XD'
            $args += $excludeDirs
        }
        robocopy @args | Out-Null
        $rc = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($rc -ge 8) { throw "robocopy failed for $src -> $dest (exit code $rc)" }
}

# Backend source, scripts, manifests, prebuilt Linux scanner
Copy-Tree (Join-Path $Root 'backend\src')      (Join-Path $StageDir 'backend\src')
Copy-Tree (Join-Path $Root 'backend\scripts')  (Join-Path $StageDir 'backend\scripts')
Copy-Item (Join-Path $Root 'backend\package.json')      (Join-Path $StageDir 'backend\package.json') -Force
if (Test-Path (Join-Path $Root 'backend\package-lock.json')) {
    Copy-Item (Join-Path $Root 'backend\package-lock.json') (Join-Path $StageDir 'backend\package-lock.json') -Force
}
New-Item -ItemType Directory -Path (Join-Path $StageDir 'backend\bin') -Force | Out-Null
Copy-Item $LinuxScanner (Join-Path $StageDir 'backend\bin\scanner') -Force

# Frontend prebuilt dist + source (for Docker multi-stage build)
Copy-Tree (Join-Path $Root 'frontend') (Join-Path $StageDir 'frontend') @('node_modules')

# Go scanner source (allows Docker build on arm64/amd64)
Copy-Tree (Join-Path $Root 'scanner') (Join-Path $StageDir 'scanner') @()
Get-ChildItem -Path (Join-Path $StageDir 'scanner') -Filter '*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force
if (Test-Path (Join-Path $StageDir 'scanner\scanner')) { Remove-Item -Force (Join-Path $StageDir 'scanner\scanner') }

# Root deployment & app files
foreach ($f in @('Dockerfile', 'docker-compose.yml', '.dockerignore', 'start.sh', 'DEPLOY_LINUX.md', 'mikan_scanner.py', 'banner.txt', 'README.md', 'LICENSE', 'VERSION')) {
    Copy-Item (Join-Path $Root $f) (Join-Path $StageDir $f) -Force
}

# Normalize LF line endings on shell script & Docker files so Linux runs cleanly
foreach ($lf in @('start.sh', 'Dockerfile', 'docker-compose.yml', '.dockerignore', 'mikan_scanner.py')) {
    $fp = Join-Path $StageDir $lf
    if (Test-Path $fp) {
        $txt = [System.IO.File]::ReadAllText($fp).Replace("`r`n", "`n")
        [System.IO.File]::WriteAllText($fp, $txt, (New-Object System.Text.UTF8Encoding($false)))
    }
}

# ── 4. Create tar.gz ────────────────────────────────────────────────────
Write-Host "[4/4] archiving -> $TarName ..." -ForegroundColor Green
$Tar = Resolve-Exe 'tar.exe' @("$env:SystemRoot\System32\tar.exe")
Push-Location $DistDir
try {
    Invoke-Native $Tar @('-czf', $TarName, $StageName) 'tar -czf'
} finally {
    Pop-Location
}

Remove-Item -Recurse -Force $StageDir -ErrorAction SilentlyContinue

$sz = [math]::Round((Get-Item $TarPath).Length / 1MB, 2)
Write-Host ""
Write-Host "Done: $TarPath ($sz MB)" -ForegroundColor Cyan
Write-Host "SHA256: $((Get-FileHash $TarPath -Algorithm SHA256).Hash)" -ForegroundColor DarkGray
