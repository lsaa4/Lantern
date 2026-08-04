@echo off
title Lantern
cd /d "%~dp0"

:: ============ Startup Banner ============
color 0A
echo.
type banner.txt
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

:: Release port 5173 (only kill Lantern's own processes)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":5173 " ^| findstr LISTENING 2^>nul') do (
    for /f "usebackq tokens=2 delims==" %%c in (`wmic process where processid=%%a get commandline /value 2^>nul ^| find "="`) do (
        echo %%c | findstr /i "lantern backend index.js" >nul && taskkill /F /PID %%a >nul 2>&1
    )
)

ping -n 2 127.0.0.1 >nul

echo Starting Lantern server...
echo.

set NODE_OPTIONS=--openssl-legacy-provider
".\runtime\node.exe" ".\backend\src\index.js"

pause
