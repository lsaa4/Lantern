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
        & go build -ldflags "-s -w" -o scanner.exe . 2>&1 | Out-Null
        $buildOk = ($LASTEXITCODE -eq 0) -and (Test-Path "scanner.exe")
        Pop-Location
        if ($buildOk) {
            New-Item -ItemType Directory -Path (Split-Path $scannerExe) -Force | Out-Null
            Copy-Item (Join-Path $root "scanner\scanner.exe") $scannerExe -Force
            Write-Host "    编译成功" -ForegroundColor Green
        } else {
            Write-Host "    编译失败 (exit=$LASTEXITCODE) - 将使用原生扫描" -ForegroundColor Red
        }
    } else {
        Write-Host "    Go 未安装 - 将使用原生扫描" -ForegroundColor Yellow
    }
    Write-Host ""
}

# ── 释放端口 ───────────────────────────────────────────────
function Free-Port($port) {
    $pids = netstat -ano 2>$null | Where-Object { $_ -match ":$port\s" -and $_ -match "LISTENING" } | ForEach-Object {
        $parts = $_ -split '\s+'
        $parts[-1]
    } | Sort-Object -Unique
    if ($pids) {
        # 仅当占用进程是本项目进程（node/命令行含 lantern 或 backend）时才强杀，避免误杀无关进程
        $killList = @()
        foreach ($pid in $pids) {
            $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$pid" -ErrorAction SilentlyContinue).CommandLine
            if ($cmd -match "lantern" -or $cmd -match "backend" -or $cmd -match "index\.js") {
                $killList += $pid
            } else {
                Write-Host "  Port $port 被无关进程 PID=$pid 占用，跳过" -ForegroundColor Yellow
            }
        }
        if ($killList.Count -gt 0) {
            Write-Host "  释放端口 $port (PID: $($killList -join ', '))..." -ForegroundColor Yellow
            $killList | ForEach-Object { taskkill /F /PID $_ 2>$null | Out-Null }
            Start-Sleep -Milliseconds 500
        }
    }
}

Free-Port 3001
Free-Port 5173

# ── 启动后端 ───────────────────────────────────────────────
Write-Host "[1/2] 启动后端 (端口 3001)..." -ForegroundColor Green
$be = Start-Process cmd -ArgumentList "/c cd /d `"$root\backend`" && set PORT=3001&& npm run dev" -WindowStyle Normal -PassThru
Start-Sleep -Seconds 3

# ── 启动前端 ───────────────────────────────────────────────
Write-Host "[2/2] 启动前端 (端口 5173)..." -ForegroundColor Green
$fe = Start-Process cmd -ArgumentList "/c cd /d `"$root\frontend`" && npm run dev" -WindowStyle Normal -PassThru

Write-Host ""
Write-Host "  Frontend: http://localhost:5173" -ForegroundColor Green
Write-Host "  Backend:  http://localhost:3001" -ForegroundColor Green
Write-Host ""
