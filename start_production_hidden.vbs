' start_production_hidden.vbs - Completely invisible background launcher for NITI ENTITY Local Production
Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

strScriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
strNodeCmd = "node"

' Check if custom Antigravity node exists
strCustomNode = "C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd"
If fso.FileExists(strCustomNode) Then
    strNodeCmd = """" & strCustomNode & """"
End If

strCommand = "cmd /c cd /d """ & strScriptDir & """ && " & strNodeCmd & " """ & strScriptDir & "\localProductionSupervisor.js"""

' Run completely hidden (window style 0, do not wait)
WshShell.Run strCommand, 0, False
