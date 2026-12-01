param([ValidateSet('Status','Pause','Resume')][string]$Action = 'Status')
$ErrorActionPreference = 'Stop'
$env:PSModulePath = Join-Path ([Environment]::GetFolderPath('Windows')) 'System32/WindowsPowerShell/v1.0/Modules'
$root = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'JankBotAutomation'
$config = Get-Content -LiteralPath (Join-Path $root 'config.json') -Raw | ConvertFrom-Json
if ($config.OwnerSid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { throw 'Automation belongs to another owner.' }
$tasks = @('JankBot Protected Startup','JankBot Daily Data Refresh')
. (Join-Path $PSScriptRoot 'tailscale-control.ps1')
if ($Action -eq 'Pause') {
  Set-Content -LiteralPath (Join-Path $root 'state/paused') -Value 'Paused explicitly by the owner.'
  foreach ($task in $tasks) {
    Disable-ScheduledTask -TaskName $task | Out-Null
    Stop-ScheduledTask -TaskName $task
  }
  $disabled = Disable-DemoFunnel $config.TailscaleExe $config.PublicOrigin
  & (Join-Path $PSScriptRoot 'stop-public.ps1') -PrivateDir $config.PrivateDir -IgnoreStale
  if ($disabled) { Write-Output 'Automatic hosting and data refresh are paused. Public access is disabled.' }
  else { Write-Output 'Automatic hosting and data refresh are paused. The app is stopped; Tailscale status could not be confirmed.' }
} elseif ($Action -eq 'Resume') {
  Remove-Item -LiteralPath (Join-Path $root 'state/paused') -ErrorAction SilentlyContinue
  foreach ($task in $tasks) { Enable-ScheduledTask -TaskName $task | Out-Null }
  if ((Get-ScheduledTask -TaskName 'JankBot Protected Startup').State -ne 'Running') { Start-ScheduledTask -TaskName 'JankBot Protected Startup' }
  Write-Output 'Protected automatic hosting resumed. The controller will publish only after readiness passes.'
} else {
  foreach ($name in $tasks) {
    $task = Get-ScheduledTask -TaskName $name
    $info = Get-ScheduledTaskInfo -TaskName $name
    $outcome = if ($task.State -eq 'Running') { 'Running' } elseif ($task.State -eq 'Disabled') { 'Paused' } elseif ($info.LastTaskResult -eq 0) { 'Success' } else { "Result code $($info.LastTaskResult)" }
    [pscustomobject]@{Task=$name;State=[string]$task.State;LastRun=$info.LastRunTime;NextRun=$info.NextRunTime;Outcome=$outcome}
  }
  Write-Output "Paused: $(Test-Path -LiteralPath (Join-Path $root 'state/paused'))"
  Write-Output "Protected maintenance log: $root/state/automation.log"
}
