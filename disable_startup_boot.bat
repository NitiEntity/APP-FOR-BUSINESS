@echo off
title Disable Auto-Start on Windows Boot - PortalLedger
color 0c

set TARGET="%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PortalLedger Accounting.lnk"
if exist %TARGET% (
    del %TARGET%
    echo ======================================================================
    echo  [REMOVED] PortalLedger has been removed from Windows Startup.
    echo ======================================================================
) else (
    echo [INFO] Startup shortcut not found. Nothing to remove.
)
echo.
pause
