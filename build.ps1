# Build Go Scanner for Lantern
# Usage: .\build.ps1

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ScannerDir = Join-Path $Root "scanner"
$OutputDir = Join-Path $Root "backend\bin"
$OutputExe = Join-Path $OutputDir "scanner.exe"

Write-Host "=== Lantern - Go Scanner Builder ===" -ForegroundColor Cyan

# Check Go
$goCmd = Get-Command go -ErrorAction SilentlyContinue
if (-not $goCmd) {
    $goPaths = @(
        "$env:ProgramFiles\Go\bin\go.exe",
        "${env:ProgramFiles(x86)}\Go\bin\go.exe",
        "$env:LOCALAPPDATA\Go\bin\go.exe"
    )
    $goCmd = $goPaths | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $goCmd) {
        Write-Host "ERROR: Go not found. Install from https://go.dev/dl/" -ForegroundColor Red
        exit 1
    }
}

Write-Host "Go: $(& $goCmd version)" -ForegroundColor Green

# Set Go proxy for China
$env:GOPROXY = "https://goproxy.cn,direct"
$env:CGO_ENABLED = "0"

# Build
Write-Host "Building scanner.exe..." -ForegroundColor Yellow
Push-Location $ScannerDir
try {
    & $goCmd mod tidy 2>&1 | Out-Null
    & $goCmd build -ldflags "-s -w" -o scanner.exe . 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: Build failed" -ForegroundColor Red
        exit 1
    }
} finally {
    Pop-Location
}

# Copy to backend/bin
if (-not (Test-Path $OutputDir)) {
    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}
$src = Join-Path $ScannerDir "scanner.exe"
Copy-Item $src $OutputExe -Force

$size = [math]::Round((Get-Item $OutputExe).Length / 1MB, 2)
Write-Host "Built: $OutputExe ($size MB)" -ForegroundColor Green
