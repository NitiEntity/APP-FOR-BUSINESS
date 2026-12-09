@echo off
title PortalLedger - Indian Shop Accounting & Tally Prime Sync
color 0b
echo ======================================================================
echo           PortalLedger: Daily Sales & Purchase Accounting
echo                 Integrated with Tally Prime (Port 9000)
echo ======================================================================
echo.

cd /d "%~dp0"

echo [1/2] Checking Server runtime...
set NODE_CMD="%APPDATA%\Antigravity\bin\agy-node.cmd"
if not exist %NODE_CMD% (
    set NODE_CMD="C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd"
)
if not exist %NODE_CMD% (
    set NODE_CMD=node
)

echo [2/2] Starting local accounting server on http://localhost:3300 ...
start "" http://localhost:3300
%NODE_CMD% server.js

pause
