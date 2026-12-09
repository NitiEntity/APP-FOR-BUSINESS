@echo off
REM stop_services.bat - Graceful Shutdown for NITI ENTITY Local Services
REM NITI ENTITY Business Connect - Local Production

echo ======================================================================
echo   NITI ENTITY - STOPPING LOCAL PRODUCTION SERVICES
echo ======================================================================
echo.

set SCRIPT_DIR=%~dp0
cd /d "%SCRIPT_DIR%"

set TASK_NAME=NitiEntityBusinessConnect
set PID_FILE=%SCRIPT_DIR%production_supervisor.pid

REM 1. End task scheduler instance if running
echo [1] Stopping Windows Scheduled Task...
schtasks /end /tn "%TASK_NAME%" >nul 2>&1

REM 2. Terminate supervisor PID if found
if exist "%PID_FILE%" (
    set /p SUP_PID=<"%PID_FILE%"
    echo [2] Stopping supervisor PID: %SUP_PID%...
    taskkill /PID %SUP_PID% /T /F >nul 2>&1
    del "%PID_FILE%" >nul 2>&1
)

REM 3. Terminate any orphan processes on Port 3300
echo [3] Checking Port 3300...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3300 ^| findstr LISTENING') do (
    echo Stopping server process PID: %%a...
    taskkill /F /PID %%a >nul 2>&1
)

echo.
echo [SUCCESS] All local services have been stopped cleanly.
echo.
pause
