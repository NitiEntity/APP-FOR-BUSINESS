# register_cloud_sync_task.ps1 - Register NITI ENTITY Cloud Sync Agent as Windows Scheduled Task
# Runs in background at user logon without opening a visible cmd window.

$TaskName = "NitiEntityCloudSyncAgent"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodePath = "C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd"
$AgentScript = Join-Path $ScriptDir "cloudSyncAgent.js"

Write-Host "======================================================================"
Write-Host "  NITI ENTITY - Register Cloud Synchronization Background Task"
Write-Host "======================================================================"
Write-Host "Task Name:   $TaskName"
Write-Host "Script:      $AgentScript"
Write-Host "Node Exec:   $NodePath"

# Action to run node in background
$Action = New-ScheduledTaskAction -Execute $NodePath -Argument "`"$AgentScript`"" -WorkingDirectory $ScriptDir

# Trigger at logon of current user
$Trigger = New-ScheduledTaskTrigger -AtLogOn

# Settings: restart on failure, keep running indefinitely
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 365)

# Register or update task
try {
    Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description "NITI ENTITY Cloud Gateway Local Outbound Synchronization Agent" -Force
    Write-Host "`n[SUCCESS] Scheduled task '$TaskName' registered successfully." -ForegroundColor Green
    Write-Host "The agent will automatically start upon Windows login and reconnect if network drops."
} catch {
    Write-Host "`n[ERROR] Failed to register task: $_" -ForegroundColor Red
}
