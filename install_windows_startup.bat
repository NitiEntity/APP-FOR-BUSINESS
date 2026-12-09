@echo off
REM install_windows_startup.bat - Windows Task Scheduler Auto-Start Installer
REM NITI ENTITY Business Connect - Local-First Production

echo ======================================================================
echo   NITI ENTITY - WINDOWS PRODUCTION AUTO-STARTUP INSTALLER
echo   Configuring Task Scheduler & Automatic Crash Recovery...
echo ======================================================================
echo.

set SCRIPT_DIR=%~dp0
cd /d "%SCRIPT_DIR%"

set TASK_NAME=NitiEntityBusinessConnect
set VBS_LAUNCHER=%SCRIPT_DIR%start_production_hidden.vbs

REM 1. Clean up legacy startup shortcuts if present
set STARTUP_SHORTCUT=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PortalLedger Accounting.lnk
if exist "%STARTUP_SHORTCUT%" (
    echo [1] Removing legacy startup shortcut to prevent duplicate processes...
    del "%STARTUP_SHORTCUT%" >nul 2>&1
)

REM 2. Register Windows Scheduled Task
echo [2] Registering Windows Scheduled Task: %TASK_NAME%...
schtasks /create /tn "%TASK_NAME%" /tr "wscript.exe \"%VBS_LAUNCHER%\"" /sc onlogon /rl highest /f >nul 2>&1

if %ERRORLEVEL% equ 0 (
    echo [SUCCESS] Windows Task Scheduler registered task with elevated privileges!
) else (
    echo [INFO] Falling back to standard user logon task...
    schtasks /create /tn "%TASK_NAME%" /tr "wscript.exe \"%VBS_LAUNCHER%\"" /sc onlogon /f
)

REM 3. Stop any existing loose instances before launching
echo [3] Stopping any previous loose server processes...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3300 ^| findstr LISTENING') do (
    taskkill /F /PID %%a >nul 2>&1
)

REM 4. Launch supervisor immediately
echo [4] Starting production supervisor in background...
schtasks /run /tn "%TASK_NAME%" >nul 2>&1

echo.
echo ======================================================================
echo   INSTALLATION COMPLETED SUCCESSFULLY!
echo   Task Name:      %TASK_NAME%
echo   Mode:           Windows Task Scheduler (Auto-Start on Logon)
echo   Window Style:   Completely Hidden (No black cmd windows)
echo   Web App URL:    http://127.0.0.1:3300
echo   Tally URL:      http://127.0.0.1:9000 (Loopback only)
echo   Supervisor Log: %SCRIPT_DIR%logs\supervisor.log
echo   Health Log:     %SCRIPT_DIR%logs\startup_health.json
echo ======================================================================
echo.
pause
