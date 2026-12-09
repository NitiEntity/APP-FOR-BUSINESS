@echo off
title NITI ENTITY - TallyPrime Windows Local Synchronization Agent
cd /d "%~dp0"
echo ======================================================================
echo   NITI ENTITY - TALLYPRIME LOCAL SYNCHRONIZATION AGENT
echo   Outbound Local Polling Loop - Port 9000 Protected
echo ======================================================================
echo.
"C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd" tallySyncAgent.js
pause
