function Disable-DemoFunnel([string]$Exe, [string]$Origin) {
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $raw = & $Exe funnel status --json 2>$null
    if ($LASTEXITCODE -ne 0) { return $false }
    $ErrorActionPreference = 'Stop'
    $status = $raw | ConvertFrom-Json
    $address = ([Uri]$Origin).Host + ':443'
    if ($status.AllowFunnel.$address -ne $true) { return $true }
    $ErrorActionPreference = 'Continue'
    & $Exe funnel --https=443 off 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Tailscale could not disable the configured public forwarding.' }
    $raw = & $Exe funnel status --json 2>$null
    if ($LASTEXITCODE -ne 0) { return $false }
    $ErrorActionPreference = 'Stop'
    $status = $raw | ConvertFrom-Json
    if ($status.AllowFunnel.$address -eq $true) { throw 'Public forwarding remains enabled.' }
    return $true
  } finally { $ErrorActionPreference = $previousPreference }
}
