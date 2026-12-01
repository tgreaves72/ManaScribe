param([Parameter(Mandatory=$true)][string]$OwnerFile, [Parameter(Mandatory=$true)][string]$PrivateFile, [Parameter(Mandatory=$true)][string]$Bundle, [Parameter(Mandatory=$true)][string]$Stage, [Parameter(Mandatory=$true)][string]$ConfigFile)
$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Updater unexpectedly has administrator privileges.' }
foreach ($file in @($OwnerFile,$PrivateFile,$ConfigFile)) {
  $denied = $false
  try { $null = [IO.File]::ReadAllText($file) } catch [UnauthorizedAccessException] { $denied = $true }
  if (-not $denied) { throw 'Updater can read a private owner/control file.' }
}
$denied = $false
try { [IO.File]::WriteAllText((Join-Path $Bundle '.write-denial-probe'),'probe') } catch [UnauthorizedAccessException] { $denied = $true }
if (-not $denied) { throw 'Updater can modify sealed code.' }
$null = [IO.File]::ReadAllText((Join-Path $Bundle 'package.json'))
$probe = Join-Path $Stage 'account-probe'
[IO.File]::WriteAllText($probe,'probe')
[IO.File]::Delete($probe)
Write-Output 'PASS: non-admin updater; owner/control files denied; sealed code read-only; staging writable.'
