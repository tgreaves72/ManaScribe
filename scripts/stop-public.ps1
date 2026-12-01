param([string]$PrivateDir = "", [switch]$IgnoreStale)
$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot
$private = if ($PrivateDir) { [IO.Path]::GetFullPath($PrivateDir) } else { Join-Path $project ".runtime" }
if (-not $PrivateDir) {
  $automation = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'JankBotAutomation/state'
  if (Test-Path -LiteralPath $automation) {
    Set-Content -LiteralPath (Join-Path $automation 'paused') -Value 'Paused by the manual stop command.'
    . (Join-Path $PSScriptRoot 'tailscale-control.ps1')
    $configuration = Get-Content -LiteralPath (Join-Path (Split-Path -Parent $automation) 'config.json') -Raw | ConvertFrom-Json
    if (-not (Disable-DemoFunnel $configuration.TailscaleExe $configuration.PublicOrigin)) { Write-Warning 'Could not verify Tailscale state; the managed application will still be stopped.' }
  }
}
$path = Join-Path $private "demo-processes.json"
if (-not (Test-Path -LiteralPath $path)) { throw "No managed demo process record found." }
$record = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
foreach ($identity in $record.Supervisors) {
  $process = Get-Process -Id $identity.Id -IncludeUserName -ErrorAction SilentlyContinue
  if (-not $process) { continue }
  if ($process.ProcessName -ne "powershell" -or $process.UserName -ne $identity.UserName -or $process.StartTime.ToUniversalTime().ToString('o') -ne $identity.Started) {
    if ($IgnoreStale) { Write-Warning "Ignored a stale process record; no unrelated process was stopped."; continue }
    throw "PID $($identity.Id) belongs to another process. Refusing to stop it."
  }
  & taskkill /PID $identity.Id /T /F | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not stop the managed supervisor." }
}
Write-Output "Managed demo processes stopped. The Ollama instance on port 11434 was not changed."
