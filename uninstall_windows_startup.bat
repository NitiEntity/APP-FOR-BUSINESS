@echo off
REM uninstall_windows_startup.bat - Remove Windows Scheduled Task
REM NITI ENTITY Business Connect - Local Production

echo ======================================================================
echo   NITI ENTITY - UNINSTALLING WINDOWS AUTO-STARTUP TASK
echo ======================================================================
echo.

set TASK_NAME=NitiEntityBusinessConnect

echo [1] Stopping task...
schtasks /end /tn "%TASK_NAME%" >nul 2>&1

echo [2] Deleting scheduled task...
schtasks /delete /tn "%TASK_NAME%" /f >nul 2>&1

if %ERRORLEVEL% equ 0 (
    echo [SUCCESS] Windows Task '%TASK_NAME%' removed successfully.
) else (
    echo [INFO] Task was already removed or not found.
)

echo.
pause
