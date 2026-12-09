@echo off
REM uninstall_tally_connector_service.bat - Windows Service Uninstaller
REM NITI ENTITY Business Connect - Permanent TallyPrime Connector

echo ======================================================================
echo   NITI ENTITY - TALLYPRIME CONNECTOR SERVICE UNINSTALLER
echo ======================================================================
echo.

set TASK_NAME=NitiEntityTallyConnector

echo [1] Stopping background service task...
schtasks /end /tn "%TASK_NAME%" >nul 2>&1

echo [2] Removing Windows Scheduled Task...
schtasks /delete /tn "%TASK_NAME%" /f >nul 2>&1

if %ERRORLEVEL% equ 0 (
    echo [SUCCESS] Windows Background Service task removed cleanly.
) else (
    echo [INFO] Task was already removed or not found.
)

echo.
pause
