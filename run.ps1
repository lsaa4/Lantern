$root = $PSScriptRoot

Write-Host "Lantern - 启动中..." -ForegroundColor Cyan

# ── 检查 Go 扫描器 ─────────────────────────────────────────
$scannerExe = Join-Path $root "backend\bin\scanner.exe"
if (-not (Test-Path $scannerExe)) {
    Write-Host "[!] Go 扫描器未编译" -ForegroundColor Yellow
    $goCmd = Get-Command go -ErrorAction SilentlyContinue
    if ($goCmd) {
        Write-Host "    编译中..."
        $env:GOPROXY = "https://goproxy.cn,direct"
        $env:CGO_ENABLED = "0"
        Push-Location (Join-Path $root "scanner")
        & go build -ldflags "-s -w" -o scanner.exe . 2>$null
        Pop-Location
        if (Test-Path (Join-Path $root "scanner\scanner.exe")) {
            New-Item -ItemType Directory -Path (Split-Path $scannerExe) -Force | Out-Null
            Copy-Item (Join-Path $root "scanner\scanner.exe") $scannerExe -Force
            Write-Host "    编译成功" -ForegroundColor Green
        } else {
            Write-Host "    编译失败 - 将使用原生扫描" -ForegroundColor Red
        }
    } else {
        Write-Host "    Go 未安装 - 将使用原生扫描" -ForegroundColor Yellow
    }
    Write-Host ""
}

# ── 释放端口 ───────────────────────────────────────────────
function Free-Port($port) {
    $pids = netstat -ano 2>$null | Where-Object { $_ -match "LISTENING.*:$port\s" } | ForEach-Object {
        $parts = $_ -split '\s+'
        $parts[-1]
    }
    if ($pids) {
        Write-Host "  释放端口 $port (PID: $($pids -join ', '))..." -ForegroundColor Yellow
        $pids | ForEach-Object { taskkill /F /PID $_ 2>$null | Out-Null }
        Start-Sleep -Milliseconds 500
    }
}

Free-Port 3001
Free-Port 5173

# ── 启动后端 ───────────────────────────────────────────────
Write-Host "[1/2] 启动后端 (端口 3001)..." -ForegroundColor Green
$be = Start-Process cmd -ArgumentList "/c cd /d `"$root\backend`" && npm run dev" -WindowStyle Normal -PassThru
Start-Sleep -Seconds 3

# ── 启动前端 ───────────────────────────────────────────────
Write-Host "[2/2] 启动前端 (端口 5173)..." -ForegroundColor Green
$fe = Start-Process cmd -ArgumentList "/c cd /d `"$root\frontend`" && npm run dev" -WindowStyle Normal -PassThru

Write-Host ""
Write-Host "  Frontend: http://localhost:5173" -ForegroundColor Green
Write-Host "  Backend:  http://localhost:3001" -ForegroundColor Green
Write-Host ""
Read-Host "按回车打开浏览器"
Start-Process "http://localhost:5173"
