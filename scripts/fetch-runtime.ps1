# Fetch embedded runtime (node.exe + ffmpeg + python) for Lantern portable bundle.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\fetch-runtime.ps1 [-Force] [-NodeVer v24.15.0]
#
# Idempotent: skips any component whose target files already exist, unless -Force.

[CmdletBinding()]
param(
    [switch]$Force,
    [string]$NodeVer = 'v24.15.0'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Root        = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$RuntimeDir  = Join-Path $Root 'runtime'
$TmpDir      = Join-Path $env:TEMP "lantern-runtime-$(Get-Random)"

# ── Versions (pin for reproducible builds) ──────────────────────────────
$PythonVer   = '3.12.7'
$FfmpegUrlA  = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
$FfmpegUrlB  = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'

if (-not (Test-Path $RuntimeDir)) { New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null }
if (-not (Test-Path $TmpDir))     { New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null }

function Get-File($url, $dest) {
    Write-Host "  -> $url" -ForegroundColor DarkGray
    Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue
    $client = New-Object System.Net.Http.HttpClient
    $client.Timeout = [TimeSpan]::FromMinutes(10)
    $stream = $null
    $fs = $null
    try {
        $resp = $client.GetAsync($url, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        if (-not $resp) { throw "No response from $url" }
        $null = $resp.EnsureSuccessStatusCode()
        $stream = $resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
        $fs = [System.IO.File]::Create($dest)
        $stream.CopyTo($fs)
    } catch {
        if ($fs) { try { $fs.Dispose() } catch {}; $fs = $null }
        if (Test-Path $dest) { Remove-Item -Force $dest -ErrorAction SilentlyContinue }
        throw
    } finally {
        if ($fs)     { try { $fs.Dispose() } catch {} }
        if ($stream) { try { $stream.Dispose() } catch {} }
        $client.Dispose()
    }
}

function Expand-ZipSafe($zip, $out) {
    if (Test-Path $out) { Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue }
    Expand-Archive -Path $zip -DestinationPath $out -Force
}

try {
    # ════════════════════════════════════════════════════════════════════════
    # 1. Node.js (extract node.exe from the win-x64 zip)
    # ════════════════════════════════════════════════════════════════════════
    $NodeExe = Join-Path $RuntimeDir 'node.exe'
    if ($Force -or -not (Test-Path $NodeExe)) {
        Write-Host "[1/3] Fetching Node.js $NodeVer ..." -ForegroundColor Cyan
        $url = "https://nodejs.org/dist/$NodeVer/node-$NodeVer-win-x64.zip"
        $zip = Join-Path $TmpDir 'node.zip'
        Get-File $url $zip
        $ext = Join-Path $TmpDir 'node'
        Expand-ZipSafe $zip $ext
        $src = Join-Path $ext "node-$NodeVer-win-x64\node.exe"
        if (-not (Test-Path $src)) { throw "node.exe not found in archive at $src" }
        Copy-Item $src $NodeExe -Force
        $sz = [math]::Round((Get-Item $NodeExe).Length / 1MB, 1)
        Write-Host "  OK: $NodeExe ($sz MB)" -ForegroundColor Green
    } else {
        Write-Host "[1/3] node.exe present, skip" -ForegroundColor DarkGray
    }

    # ════════════════════════════════════════════════════════════════════════
    # 2. ffmpeg + ffprobe (gyan.dev essentials, fallback BtbN)
    # ════════════════════════════════════════════════════════════════════════
    $FfDir      = Join-Path $RuntimeDir 'ffmpeg'
    $FfmpegExe  = Join-Path $FfDir 'ffmpeg.exe'
    $FfprobeExe = Join-Path $FfDir 'ffprobe.exe'
    if ($Force -or -not (Test-Path $FfmpegExe) -or -not (Test-Path $FfprobeExe)) {
        Write-Host "[2/3] Fetching ffmpeg ..." -ForegroundColor Cyan
        $zip = Join-Path $TmpDir 'ffmpeg.zip'
        $ok = $false
        foreach ($url in @($FfmpegUrlA, $FfmpegUrlB)) {
            try {
                if (Test-Path $zip) { Remove-Item -Force $zip -ErrorAction SilentlyContinue }
                Get-File $url $zip
                $ext = Join-Path $TmpDir 'ffmpeg'
                Expand-ZipSafe $zip $ext
                $ff = Get-ChildItem -Path $ext -Recurse -Filter 'ffmpeg.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
                $fp = Get-ChildItem -Path $ext -Recurse -Filter 'ffprobe.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($ff -and $fp) {
                    if (-not (Test-Path $FfDir)) { New-Item -ItemType Directory -Path $FfDir -Force | Out-Null }
                    Copy-Item $ff.FullName $FfmpegExe -Force
                    Copy-Item $fp.FullName $FfprobeExe -Force
                    $ok = $true
                    Write-Host "  OK (from $url)" -ForegroundColor Green
                    break
                }
            } catch {
                Write-Host "  mirror failed: $($_.Exception.Message)" -ForegroundColor Yellow
            }
        }
        if (-not $ok) { throw "ffmpeg download/extract failed from all mirrors" }
    } else {
        Write-Host "[2/3] ffmpeg present, skip" -ForegroundColor DarkGray
    }

    # ════════════════════════════════════════════════════════════════════════
    # 3. Python embeddable (stdlib only; no pip needed)
    # ════════════════════════════════════════════════════════════════════════
    $PyDir = Join-Path $RuntimeDir 'python'
    $PyExe = Join-Path $PyDir 'python.exe'
    if ($Force -or -not (Test-Path $PyExe)) {
        Write-Host "[3/3] Fetching Python $PythonVer embeddable ..." -ForegroundColor Cyan
        $url = "https://www.python.org/ftp/python/$PythonVer/python-$PythonVer-embed-amd64.zip"
        $zip = Join-Path $TmpDir 'python.zip'
        Get-File $url $zip
        if ($Force -and (Test-Path $PyDir)) { Remove-Item -Recurse -Force $PyDir -ErrorAction SilentlyContinue }
        if (-not (Test-Path $PyDir)) { New-Item -ItemType Directory -Path $PyDir -Force | Out-Null }
        Expand-Archive -Path $zip -DestinationPath $PyDir -Force
        Write-Host "  OK: $PyExe" -ForegroundColor Green
    } else {
        Write-Host "[3/3] python present, skip" -ForegroundColor DarkGray
    }
} finally {
    try { Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue } catch {}
}

Write-Host ""
Write-Host "Runtime ready at: $RuntimeDir" -ForegroundColor Cyan
