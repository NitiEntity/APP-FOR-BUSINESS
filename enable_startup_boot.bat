@echo off
title Enable Auto-Start on Windows Boot - PortalLedger
color 0a

echo Configuring PortalLedger to start automatically on Windows Boot...
set SCRIPT="%TEMP%\create_startup_shortcut_%RANDOM%.vbs"

echo Set oWS = WScript.CreateObject("WScript.Shell") >> %SCRIPT%
echo sLinkFile = oWS.SpecialFolders("Startup") ^& "\PortalLedger Accounting.lnk" >> %SCRIPT%
echo Set oLink = oWS.CreateShortcut(sLinkFile) >> %SCRIPT%
echo oLink.TargetPath = "%~dp0start.bat" >> %SCRIPT%
echo oLink.WorkingDirectory = "%~dp0" >> %SCRIPT%
echo oLink.Description = "Auto-launch PortalLedger on Windows Startup" >> %SCRIPT%
echo oLink.IconLocation = "%SystemRoot%\System32\shell32.dll,13" >> %SCRIPT%
echo oLink.Save >> %SCRIPT%

cscript /nologo %SCRIPT%
del %SCRIPT%

echo.
echo ======================================================================
echo  [SUCCESS] PortalLedger will now launch automatically when you turn on
echo            your Windows PC!
echo ======================================================================
echo.
pause
