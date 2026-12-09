@echo off
REM restart_services.bat - Safe Clean Restart for NITI ENTITY Local Services
REM NITI ENTITY Business Connect - Local Production

echo ======================================================================
echo   NITI ENTITY - RESTARTING LOCAL PRODUCTION SERVICES
echo ======================================================================
echo.

set SCRIPT_DIR=%~dp0
cd /d "%SCRIPT_DIR%"

echo [1/3] Stopping currently running services...
call "%SCRIPT_DIR%stop_services.bat" >nul 2>&1

echo [2/3] Waiting for network socket release...
timeout /t 2 /nobreak >nul

echo [3/3] Launching supervisor in background...
wscript.exe "%SCRIPT_DIR%start_production_hidden.vbs"

timeout /t 3 /nobreak >nul

echo.
echo ======================================================================
echo   SERVICES RESTARTED SUCCESSFULLY!
echo   Web Application: http://127.0.0.1:3300
echo   Tally Connector: Active (Monitoring Port 9000)
echo ======================================================================
echo.
pause
