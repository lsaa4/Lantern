# Build Go Scanner for Lantern
# Usage: .\build.ps1

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ScannerDir = Join-Path $Root "scanner"
$OutputDir = Join-Path $Root "backend\bin"
$OutputExe = Join-Path $OutputDir "scanner.exe"

Write-Host "=== Lantern - Go Scanner Builder ===" -ForegroundColor Cyan

if (-not (Test-Path $ScannerDir)) {
    Write-Host "ERROR: Scanner directory not found at $ScannerDir" -ForegroundColor Red
    exit 1
}

# Check Go (support GO_EXE env override)
$goCmd = $null
if ($env:GO_EXE -and (Test-Path $env:GO_EXE)) {
    $goCmd = $env:GO_EXE
} else {
    $found = Get-Command go -ErrorAction SilentlyContinue
    if ($found) { $goCmd = $found.Source }
}
if (-not $goCmd) {
    $goPaths = @(
        "$env:ProgramFiles\Go\bin\go.exe",
        "${env:ProgramFiles(x86)}\Go\bin\go.exe",
        "$env:LOCALAPPDATA\Go\bin\go.exe"
    )
    $goCmd = $goPaths | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $goCmd) {
        Write-Host "ERROR: Go not found. Install from https://go.dev/dl/ or set GO_EXE" -ForegroundColor Red
        exit 1
    }
}

Write-Host "Go: $(& $goCmd version)" -ForegroundColor Green

$env:GOPROXY = "https://goproxy.cn,direct"
$env:CGO_ENABLED = "0"

Write-Host "Building scanner.exe..." -ForegroundColor Yellow
Push-Location $ScannerDir
try {
    & $goCmd mod tidy
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: go mod tidy failed" -ForegroundColor Red
        exit 1
    }
    & $goCmd build -buildvcs=false -ldflags "-s -w" -o scanner.exe .
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: Build failed" -ForegroundColor Red
        exit 1
    }
} finally {
    Pop-Location
}

if (-not (Test-Path $OutputDir)) {
    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}
$src = Join-Path $ScannerDir "scanner.exe"
Copy-Item $src $OutputExe -Force

$size = [math]::Round((Get-Item $OutputExe).Length / 1MB, 2)
Write-Host "Built: $OutputExe ($size MB)" -ForegroundColor Green
