param([ValidateSet('Startup','Refresh','Check')][string]$Mode = 'Startup', [switch]$ForceRefresh)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'automation-common.ps1')
. (Join-Path $PSScriptRoot 'tailscale-control.ps1')
$config = Get-AutomationConfig
. (Join-Path $PSScriptRoot 'maintenance-job.ps1')
$mutex = New-MaintenanceMutex
$hostControl = Get-Content -LiteralPath (Join-Path $config.PrivateDir 'host-control.json') -Raw | ConvertFrom-Json
$headers = @{Authorization="Bearer $($hostControl.token)"}
$pausedFile = Join-Path $automationRoot 'state/paused'
$attemptFile = Join-Path $automationRoot 'state/refresh-attempt.json'
$activeFile = Join-Path $automationRoot 'state/active.json'
$published = $false
function Pause-Public {
  $null = Disable-DemoFunnel $config.TailscaleExe $config.PublicOrigin
}
function Get-Readiness {
  try {
    $result = Invoke-RestMethod 'http://127.0.0.1:3000/api/ready' -Headers $headers -TimeoutSec 10
    return $result.ready -eq $true
  } catch { return $false }
}
function Get-Forwarding {
  $raw = & $config.TailscaleExe funnel status --json 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect Tailscale forwarding.' }
  $value = $raw | ConvertFrom-Json
  $address = ([Uri]$config.PublicOrigin).Host + ':443'
  return $value.AllowFunnel.$address -eq $true -and $value.Web.$address.Handlers.'/'.Proxy -eq 'http://127.0.0.1:3000'
}
function Refresh-IfDue([bool]$Always) {
  $due = $true
  if (Test-Path -LiteralPath (Join-Path $automationRoot 'state/current.json')) {
    $current = Get-CurrentDataset
    $due = ([DateTime]::UtcNow - [DateTime]::Parse($current.Metadata.enrichedAt).ToUniversalTime()).TotalHours -ge 24
  }
  if (-not $due -and -not $Always) { return }
  if (-not $Always -and (Test-Path -LiteralPath $attemptFile)) {
    $last = Get-Content -LiteralPath $attemptFile -Raw | ConvertFrom-Json
    if (([DateTime]::UtcNow - [DateTime]::Parse($last.At).ToUniversalTime()).TotalHours -lt 1) { return }
  }
  Write-AtomicJson $attemptFile @{At=[DateTime]::UtcNow.ToString('o')}
  Update-PreparedDataset $config
}
function Start-VerifiedDemo {
  if (Test-Path -LiteralPath $pausedFile) { throw 'Automatic hosting was paused by the owner.' }
  $tailnet = & $config.TailscaleExe status --json 2>$null | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or $tailnet.BackendState -ne 'Running' -or "https://$($tailnet.Self.DNSName.TrimEnd('.'))" -ne $config.PublicOrigin) { throw 'Tailscale needs its existing signed-in connection; no unattended sign-in is attempted.' }
  $dataset = Get-CurrentDataset
  foreach ($field in @('updatedAt','sourceUpdatedAt','priceUpdatedAt','tagsUpdatedAt','rulingsUpdatedAt','enrichedAt','deckZonesUpdatedAt','combosUpdatedAt')) {
    $age = [DateTime]::UtcNow - [DateTime]::Parse($dataset.Metadata.$field).ToUniversalTime()
    if ($age.TotalDays -gt 7 -or $age.TotalMinutes -lt -5) { throw 'Prepared snapshot expired or has invalid source timestamps; publishing remains disabled.' }
  }
  $activeId = $null
  if (Test-Path -LiteralPath $activeFile) { $activeId = (Get-Content -LiteralPath $activeFile -Raw | ConvertFrom-Json).Dataset }
  $ready = Get-Readiness
  if (-not $ready -or $activeId -ne $dataset.Id) {
    $null = Get-AutomationConfig
    $dataset = Get-CurrentDataset -Verify
    Pause-Public
    if (Test-Path -LiteralPath (Join-Path $config.PrivateDir 'demo-processes.json')) { & (Join-Path $PSScriptRoot 'stop-public.ps1') -PrivateDir $config.PrivateDir -IgnoreStale | Out-Null }
    & (Join-Path $PSScriptRoot 'start-public.ps1') -PrivateDir $config.PrivateDir -DataDir $dataset.Directory -PublicOrigin $config.PublicOrigin | Out-Null
    if (-not (Get-Readiness)) { throw 'Protected demo did not pass readiness.' }
    Write-AtomicJson $activeFile @{Dataset=$dataset.Id;Started=[DateTime]::UtcNow.ToString('o')}
    Write-MaintenanceLog 'Restricted web and model services started with the validated dataset.'
  }
  if (Test-Path -LiteralPath $pausedFile) { throw 'Automatic publishing was paused by the owner.' }
  if (-not (Get-Forwarding)) {
    & (Join-Path $PSScriptRoot 'publish-free.ps1') -PrivateDir $config.PrivateDir | Out-Null
    if (-not (Get-Forwarding)) { throw 'Public forwarding did not pass verification.' }
    Write-MaintenanceLog 'Protected public web forwarding enabled; Ollama stays private.'
  }
}
try {
  if ($Mode -eq 'Refresh') {
    if (-not (Enter-MaintenanceMutex $mutex)) { Write-MaintenanceLog 'Refresh skipped: another protected maintenance operation is active.'; exit 0 }
    try { Refresh-IfDue ([bool]$ForceRefresh) } finally { $mutex.ReleaseMutex() }
    exit 0
  }
  if ($Mode -eq 'Check') {
    $current = Get-CurrentDataset
    if (-not (Get-Readiness)) { throw 'Protected readiness failed.' }
    Write-Output "Protected automation check passed. Current dataset: $($current.Id)"
    exit 0
  }
  while ($true) {
    try {
      if (-not (Test-Path -LiteralPath $pausedFile)) {
        if ($published -and -not (Get-Forwarding)) {
          Set-Content -LiteralPath $pausedFile -Value 'Public forwarding was disabled externally. Explicit resume is required.'
          Write-MaintenanceLog 'Automatic publishing paused because public forwarding was disabled externally.'
        } else {
          if (-not (Get-Readiness)) { Pause-Public }
          if (Enter-MaintenanceMutex $mutex) {
            try {
              try { Refresh-IfDue $false } catch { Write-MaintenanceLog "Refresh failed; existing unexpired data is not replaced. $($_.Exception.Message)" }
              Start-VerifiedDemo
              $published = $true
            } finally { $mutex.ReleaseMutex() }
          }
        }
      } else {
        Pause-Public
        if ($published -or -not $pauseHandled) {
          if (Test-Path -LiteralPath (Join-Path $config.PrivateDir 'demo-processes.json')) { & (Join-Path $PSScriptRoot 'stop-public.ps1') -PrivateDir $config.PrivateDir -IgnoreStale | Out-Null }
          $pauseHandled = $true
        }
        $published = $false
      }
      if (-not (Test-Path -LiteralPath $pausedFile)) { $pauseHandled = $false }
    } catch {
      Pause-Public
      $published = $false
      Write-MaintenanceLog "Startup/recovery blocked. $($_.Exception.Message)"
    }
    Start-Sleep -Seconds 60
  }
} catch {
  Write-MaintenanceLog "Maintenance failed. $($_.Exception.Message)"
  throw
} finally { $mutex.Dispose() }
