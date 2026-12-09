@echo off
title Create Desktop Shortcut for PortalLedger
color 0a

echo Creating Desktop shortcut for PortalLedger Accounting...
set SCRIPT="%TEMP%\create_portal_shortcut_%RANDOM%.vbs"

echo Set oWS = WScript.CreateObject("WScript.Shell") >> %SCRIPT%
echo sLinkFile = oWS.SpecialFolders("Desktop") ^& "\PortalLedger Accounting.lnk" >> %SCRIPT%
echo Set oLink = oWS.CreateShortcut(sLinkFile) >> %SCRIPT%
echo oLink.TargetPath = "%~dp0start.bat" >> %SCRIPT%
echo oLink.WorkingDirectory = "%~dp0" >> %SCRIPT%
echo oLink.Description = "Launch PortalLedger Shop Accounting and CRM" >> %SCRIPT%
echo oLink.IconLocation = "%SystemRoot%\System32\shell32.dll,13" >> %SCRIPT%
echo oLink.Save >> %SCRIPT%

cscript /nologo %SCRIPT%
del %SCRIPT%

echo.
echo ======================================================================
echo  [SUCCESS] "PortalLedger Accounting" shortcut created on your Desktop!
echo ======================================================================
echo You can now simply double-click the desktop icon every morning to open
echo the app.
echo.
pause
