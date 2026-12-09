# install_tally_connector.ps1 - PowerShell Installer & Service Verifier
# NITI ENTITY Business Connect - TallyPrime Connector Windows Service

$taskName = "NitiEntityTallyConnector"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$vbsPath = Join-Path $scriptDir "run_connector_hidden.vbs"

Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "  NITI ENTITY - TALLYPRIME CONNECTOR WINDOWS SETUP (PowerShell)" -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check Node.js
$nodeCmd = Get-Command "node" -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Host "[ERROR] Node.js is not found in system PATH." -ForegroundColor Red
    return
}
Write-Host "[1] Node.js found at: $($nodeCmd.Source)" -ForegroundColor Green

# 2. Register Scheduled Task
Write-Host "[2] Registering Scheduled Task '$taskName'..." -ForegroundColor Yellow
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`"" -WorkingDirectory $scriptDir
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

try {
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Write-Host "[SUCCESS] Task '$taskName' registered to auto-start on logon with automatic failure restart." -ForegroundColor Green
} catch {
    Write-Host "[WARN] Standard registration failed, attempting basic schtasks..." -ForegroundColor Yellow
    & schtasks /create /tn $taskName /tr "wscript.exe `"$vbsPath`"" /sc onlogon /f
}

# 3. Start task
Write-Host "[3] Starting connector service..." -ForegroundColor Yellow
Start-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

# 4. Check status
$taskState = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Write-Host "[STATUS] Task '$taskName' State: $($taskState.State)" -ForegroundColor Green
Write-Host ""
Write-Host "Connector log available at: $(Join-Path $scriptDir 'connector.log')" -ForegroundColor Cyan
