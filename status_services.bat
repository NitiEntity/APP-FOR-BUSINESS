@echo off
REM status_services.bat - Live Diagnostics & Status Dashboard
REM NITI ENTITY Business Connect - Local Production

setlocal enabledelayedexpansion
title NITI ENTITY - Production Service Status
color 0b

echo ======================================================================
echo   NITI ENTITY - LOCAL PRODUCTION STATUS DIAGNOSTICS
echo ======================================================================
echo.

set SCRIPT_DIR=%~dp0
cd /d "%SCRIPT_DIR%"

set PID_FILE=%SCRIPT_DIR%production_supervisor.pid
set HEALTH_FILE=%SCRIPT_DIR%logs\startup_health.json

REM 1. Supervisor Status
if exist "%PID_FILE%" (
    set /p SUP_PID=<"%PID_FILE%"
    echo [SUPERVISOR] Active (PID: !SUP_PID!)
) else (
    echo [SUPERVISOR] Not Running / Stoppped
)

REM 2. Port 3300 Status
netstat -aon | findstr 127.0.0.1:3300 | findstr LISTENING >nul 2>&1
if %ERRORLEVEL% equ 0 (
    echo [WEB APP]    ONLINE on http://127.0.0.1:3300
) else (
    echo [WEB APP]    OFFLINE (Port 3300 not listening)
)

REM 3. Port 9000 Status (TallyPrime)
netstat -aon | findstr 127.0.0.1:9000 | findstr LISTENING >nul 2>&1
if %ERRORLEVEL% equ 0 (
    echo [TALLYPRIME] ONLINE on http://127.0.0.1:9000 (XML Server Open)
) else (
    echo [TALLYPRIME] OFFLINE (Port 9000 Closed - Please launch TallyPrime)
)

REM 4. Windows Scheduled Task
schtasks /query /tn "NitiEntityBusinessConnect" >nul 2>&1
if %ERRORLEVEL% equ 0 (
    echo [SCHEDULER]  Task 'NitiEntityBusinessConnect' is REGISTERED (Auto-boot on)
) else (
    echo [SCHEDULER]  Scheduled task is NOT registered
)

echo.
echo ----------------------------------------------------------------------
echo Recent Supervisor Logs:
if exist "%SCRIPT_DIR%logs\supervisor.log" (
    powershell -command "Get-Content '%SCRIPT_DIR%logs\supervisor.log' -Tail 6"
) else (
    echo (No supervisor logs yet)
)

echo ======================================================================
echo.
pause
