' run_connector_hidden.vbs - Invisible background launcher for TallyPrime Connector
Set WshShell = CreateObject("WScript.Shell")
strCurDir = WshShell.CurrentDirectory
WshShell.Run "cmd /c node """ & strCurDir & "\tallyConnectorService.js"" >> """ & strCurDir & "\connector.log"" 2>&1", 0, False
