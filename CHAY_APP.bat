@echo off
chcp 65001 >nul
title LivePOS K80 - Chot don Livestream & In bill LAN
echo =======================================================
echo   LivePOS K80 - Dang khoi dong may chu...
echo =======================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [LOI] May tinh chua cai Node.js!
    echo Vui long tai va cai Node.js LTS tai: https://nodejs.org
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo Dang cai dat thu vien lan dau (chi mat ~10 giay)...
    call npm install
)

echo Mo trinh duyet tren PC sau 2 giay...
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"

node server.js
pause
