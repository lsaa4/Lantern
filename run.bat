@echo off
title Lantern

echo ================================
echo   Lantern
echo ================================
echo.

set ROOT=%~dp0
cd /d "%ROOT%"

:: Check Go Scanner binary
if not exist "backend\bin\scanner.exe" (
    echo [!] Go scanner binary not found.
    where go >nul 2>&1
    if %ERRORLEVEL% EQU 0 (
        echo     Building scanner.exe ...
        cd scanner
        set GOPROXY=https://goproxy.cn,direct
        set CGO_ENABLED=0
        go build -ldflags "-s -w" -o scanner.exe . >nul 2>&1
        cd ..
        if exist "scanner\scanner.exe" (
            if not exist "backend\bin" mkdir backend\bin
            copy /Y "scanner\scanner.exe" "backend\bin\scanner.exe" >nul
            echo     Build OK
        ) else (
            echo     Build failed - will use native scanner
        )
    ) else (
        echo     Go not found - will use native scanner
        echo     Install Go or run: powershell .\build.ps1
    )
    echo.
)

:: Release port 3001
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":3001 " ^| findstr LISTENING') do (
    taskkill /F /PID %%a >nul 2>&1
)

:: Release port 5173
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":5173 " ^| findstr LISTENING') do (
    taskkill /F /PID %%a >nul 2>&1
)

:: Short wait for ports to release
ping -n 2 127.0.0.1 >nul

echo [1/2] Starting backend...
pushd "%ROOT%backend"
start "Backend" cmd /c "npm.cmd run dev"
popd

ping -n 4 127.0.0.1 >nul

echo [2/2] Starting frontend...
pushd "%ROOT%frontend"
start "Frontend" /MIN cmd /c "npm run dev"
popd

echo.
echo ================================
echo   Started!
echo   Frontend: http://localhost:5173
echo   Backend:  http://localhost:3001
echo ================================
echo.
echo Press any key to open browser...
pause >nul
start http://localhost:5173
exit
