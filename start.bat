@echo off
title Lantern
cd /d "%~dp0"

:: ============ Startup Banner ============
color 0A
echo.
if exist "banner.txt" type banner.txt
echo.
echo  Lantern - LAN Device Discovery ^& Monitoring
echo  ================================================
echo.
color 07

if not exist "runtime\node.exe" (
    echo [ERROR] runtime\node.exe not found!
    pause
    exit /b 1
)

:: Release port 5173 (only kill Lantern's own process using Win11-compatible PowerShell CIM)
powershell -NoProfile -Command "$root = [regex]::Escape((Get-Location).Path); $ids = netstat -ano 2>$null | Where-Object { $_ -match ':5173\s' -and $_ -match 'LISTENING' } | ForEach-Object { (($_ -replace '^\s+','') -split '\s+')[-1] } | Where-Object { $_ -match '^\d+$' -and $_ -ne '0' } | Sort-Object -Unique; foreach ($p in $ids) { $c = (Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p) -ErrorAction SilentlyContinue).CommandLine; if ($c -and ($c -match $root -or ($c -match 'lantern' -and $c -match 'index\.js'))) { taskkill /F /PID $p 2>$null | Out-Null } }" >nul 2>&1

ping -n 2 127.0.0.1 >nul

echo Starting Lantern server...
echo.

".\runtime\node.exe" ".\backend\src\index.js"

pause
