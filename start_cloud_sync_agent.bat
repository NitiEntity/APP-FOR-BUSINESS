@echo off
title NITI ENTITY - Windows Local Cloud Synchronization Agent
cd /d "%~dp0"
echo ======================================================================
echo   NITI ENTITY - CLOUD GATEWAY LOCAL SYNCHRONIZATION AGENT
echo   Outbound HTTPS Polling Loop - Port 9000 and 3300 Protected
echo ======================================================================
echo.
"C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd" cloudSyncAgent.js
pause
