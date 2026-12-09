@echo off
REM install_tally_connector_service.bat - Automated Windows Background Service Installer
REM NITI ENTITY Business Connect - Permanent TallyPrime Connector

echo ======================================================================
echo   NITI ENTITY - TALLYPRIME CONNECTOR SERVICE INSTALLER
echo   Configuring Automatic Windows Background Service...
echo ======================================================================
echo.

set SCRIPT_DIR=%~dp0
cd /d "%SCRIPT_DIR%"

set TASK_NAME=NitiEntityTallyConnector
set VBS_LAUNCHER=%SCRIPT_DIR%run_connector_hidden.vbs

echo [1] Verifying Node.js environment...
where node >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo [ERROR] Node.js runtime not found in system PATH.
    echo Please ensure Node.js is installed and accessible.
    pause
    exit /b 1
)

echo [2] Registering Windows Scheduled Startup Task: %TASK_NAME%...
schtasks /create /tn "%TASK_NAME%" /tr "wscript.exe \"%VBS_LAUNCHER%\"" /sc onlogon /rl highest /f >nul 2>&1

if %ERRORLEVEL% equ 0 (
    echo [SUCCESS] Windows Background Service task registered successfully!
) else (
    echo [INFO] Registering user-level task...
    schtasks /create /tn "%TASK_NAME%" /tr "wscript.exe \"%VBS_LAUNCHER%\"" /sc onlogon /f
)

echo [3] Starting service immediately in background...
schtasks /run /tn "%TASK_NAME%" >nul 2>&1

echo.
echo ======================================================================
echo   INSTALLATION COMPLETED SUCCESSFULLY!
echo   Task Name:      %TASK_NAME%
echo   Startup Mode:   Automatic on Windows User Logon
echo   Logging to:     %SCRIPT_DIR%connector.log
echo   Tally URL:      http://127.0.0.1:9000 (Loopback only)
echo ======================================================================
echo.
pause
