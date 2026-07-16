@echo off
title Lantern
cd /d "%~dp0"

echo ====================================
echo   Lantern - Portable Edition
echo ====================================
echo.

if not exist "node.exe" (
    echo [ERROR] node.exe not found!
    pause
    exit /b 1
)

:: Release port 5173
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":5173 " ^| findstr LISTENING 2^>nul') do (
    taskkill /F /PID %%a >nul 2>&1
)

ping -n 2 127.0.0.1 >nul

echo Starting Lantern server...
echo.
echo   Open your browser to: http://localhost:5173
echo   Press Ctrl+C in this window to stop.
echo.

".\node.exe" ".\backend\src\index.js"

pause
