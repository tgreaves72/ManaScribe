param()
$ErrorActionPreference = 'Stop'
$env:PSModulePath = Join-Path ([Environment]::GetFolderPath('Windows')) 'System32/WindowsPowerShell/v1.0/Modules'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Install automatic hosting from an Administrator PowerShell as the original deployment owner.' }
$project = Split-Path -Parent $PSScriptRoot
$root = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'JankBotAutomation'
$demo = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'JankBotEmployerDemo'
$private = Join-Path $project '.runtime'
$managed = Get-Content -LiteralPath (Join-Path $demo 'managed.json') -Raw | ConvertFrom-Json
if ($managed.OwnerSid -ne $identity.User.Value) { throw 'This demo belongs to another Windows owner.' }
$node = (Get-Command node -ErrorAction Stop).Source
$programFiles = [Environment]::GetFolderPath('ProgramFiles').TrimEnd('\') + '\'
if (-not $node.StartsWith($programFiles,[StringComparison]::OrdinalIgnoreCase)) { throw 'Scheduled maintenance requires the administrator-installed Node executable under Program Files.' }
$tailscale = Join-Path $programFiles 'Tailscale/tailscale.exe'
$tailnet = & $tailscale status --json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $tailnet.BackendState -ne 'Running') { throw 'Sign into Tailscale before installing startup hosting.' }
$origin = "https://$($tailnet.Self.DNSName.TrimEnd('.'))"
foreach ($name in @('JankBot Protected Startup','JankBot Daily Data Refresh')) {
  $existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if ($existing) {
    $taskOwner = if ($existing.Principal.UserId -match '^S-1-') { $existing.Principal.UserId } else { ([Security.Principal.NTAccount]::new($existing.Principal.UserId)).Translate([Security.Principal.SecurityIdentifier]).Value }
    if ($taskOwner -ne $identity.User.Value) { throw 'An unrelated scheduled task already uses the JankBot task name.' }
    Stop-ScheduledTask -TaskName $name -ErrorAction Stop
    Disable-ScheduledTask -TaskName $name | Out-Null
  }
}
if (Test-Path -LiteralPath $root) {
  if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Automation directory cannot be linked.' }
  $rootOwner = (Get-Acl -LiteralPath $root).GetOwner([Security.Principal.SecurityIdentifier]).Value
  if ($rootOwner -notin @('S-1-5-18','S-1-5-32-544')) { throw 'Existing automation directory is not administrator-owned.' }
  $marker = Join-Path $root 'config.json'
  if (-not (Test-Path -LiteralPath $marker)) { throw 'Existing automation directory is not a managed installation.' }
  if ((Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json).OwnerSid -ne $identity.User.Value) { throw 'Automation belongs to another owner.' }
}
function Set-SealedAcl([string]$Path, [string]$ReadSid = '', [string]$WriteSid = '', [bool]$Inherit = $true) {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
  foreach ($sid in @('S-1-5-18','S-1-5-32-544')) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow')) }
  foreach ($value in @(@{Sid=$ReadSid;Rights='ReadAndExecute'},@{Sid=$WriteSid;Rights='Modify'})) {
    if ($value.Sid) {
      $flags = if ($Inherit) { 'ContainerInherit,ObjectInherit' } else { 'None' }
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($value.Sid),$value.Rights,$flags,'None','Allow'))
    }
  }
  Set-Acl -LiteralPath $Path -AclObject $acl
}
New-Item -ItemType Directory -Path $root -Force | Out-Null
Set-SealedAcl $root
$credentialPath = Join-Path $private 'maintenance-account.xml'
if (Test-Path -LiteralPath $credentialPath) {
  $credential = Import-Clixml -LiteralPath $credentialPath
  $updater = Get-LocalUser -Name ($credential.UserName.Split('\')[-1])
  if ((Test-Path -LiteralPath (Join-Path $root 'config.json')) -and (Get-Content -LiteralPath (Join-Path $root 'config.json') -Raw | ConvertFrom-Json).UpdaterSid -ne $updater.SID.Value) { throw 'Updater identity changed; refusing unattended account substitution.' }
} else {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  $password = ConvertTo-SecureString ([Convert]::ToBase64String($bytes)+'aA1!') -AsPlainText -Force
  $updater = New-LocalUser -Name ('JBUpdate_'+[Guid]::NewGuid().ToString('N').Substring(0,8)) -Password $password -PasswordNeverExpires -UserMayNotChangePassword -Description 'Isolated JankBot snapshot updater'
  Add-LocalGroupMember -SID ([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')) -Member $updater
  $credential = [pscredential]::new("$env:COMPUTERNAME\$($updater.Name)",$password)
  $credential | Export-Clixml -LiteralPath $credentialPath
}
if (Get-LocalGroupMember -SID ([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')) | Where-Object SID -eq $updater.SID) { throw 'Updater cannot be an administrator.' }
& icacls $project /deny "*$($updater.SID.Value):(OI)(CI)F" /T /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot deny updater access to the owner workspace.' }
Set-SealedAcl $root $updater.SID.Value '' $false
foreach ($folder in @('bundle','bundle/src','bundle/public','bundle/scripts','bundle/node_modules','state','datasets','staging')) { New-Item -ItemType Directory -Path (Join-Path $root $folder) -Force | Out-Null }
Set-SealedAcl (Join-Path $root 'bundle') $updater.SID.Value
Set-SealedAcl (Join-Path $root 'staging') $updater.SID.Value '' $false
foreach ($folder in @('state','datasets')) { Set-SealedAcl (Join-Path $root $folder) }
$bundle = Join-Path $root 'bundle'
$top = @('server.js','package.json','package-lock.json','model-profile.json','README.md')
$scripts = @('start-public.ps1','stop-public.ps1','publish-free.ps1','provision-demo.ps1','resource-guard.ps1','process-environment.ps1','verify-demo-account.ps1','verify-demo-node.js','verify-updater-account.ps1','manage-demo.js','prepare-snapshot.js','enrich-data.js','enrich-deck-zones.js','enrich-combos.js','maintenance-worker.js','maintenance-job.ps1','automation-common.ps1','automation-run.ps1','tailscale-control.ps1')
$files = @($top | ForEach-Object { Get-Item -LiteralPath (Join-Path $project $_) })
foreach ($directory in @('src','public','node_modules/fuse.js','node_modules/jose','node_modules/stream-json','node_modules/stream-chain')) { $files += @(Get-ChildItem -LiteralPath (Join-Path $project $directory) -File -Recurse) }
$files += @($scripts | ForEach-Object { Get-Item -LiteralPath (Join-Path $PSScriptRoot $_) })
foreach ($file in $files) {
  if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked source files cannot be installed.' }
  $relative = $file.FullName.Substring($project.Length+1)
  $target = Join-Path $bundle $relative
  New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
  Copy-Item -LiteralPath $file.FullName -Destination $target -Force
}
. (Join-Path $bundle 'scripts/automation-common.ps1')
. (Join-Path $bundle 'scripts/maintenance-job.ps1')
Assert-PlainTree $root
foreach ($directory in Get-ChildItem -LiteralPath $bundle -Directory -Recurse) { Set-SealedAcl $directory.FullName $updater.SID.Value }
foreach ($file in Get-ChildItem -LiteralPath $bundle -File -Recurse) { Protect-ControlFile $file.FullName $updater.SID.Value }
$manifest = @(Get-ChildItem -LiteralPath $bundle -File -Recurse | ForEach-Object { @{Path=$_.FullName.Substring($bundle.Length+1).Replace('\','/');Sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()} })
Write-AtomicJson (Join-Path $root 'bundle-manifest.json') $manifest
$config = @{Version=1;OwnerSid=$identity.User.Value;PrivateDir=$private;ProjectDir=$project;NodeExe=$node;NodeSha256=(Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant();TailscaleExe=$tailscale;PublicOrigin=$origin;UpdaterName=$updater.Name;UpdaterSid=$updater.SID.Value}
Write-AtomicJson (Join-Path $root 'config.json') $config
$null = Get-AutomationConfig
$probeStage = Join-Path $root 'staging/account-check'
New-Item -ItemType Directory -Path $probeStage -Force | Out-Null
Grant-UpdaterStage $probeStage $updater.SID.Value
$powershell = Join-Path $windows 'System32/WindowsPowerShell/v1.0/powershell.exe'
$verifyArgs = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$bundle/scripts/verify-updater-account.ps1`"",'-OwnerFile',"`"$project/README.md`"",'-PrivateFile',"`"$private/host-control.json`"",'-Bundle',"`"$bundle`"",'-Stage',"`"$probeStage`"",'-ConfigFile',"`"$root/config.json`"")
$probe = Start-Process -FilePath $powershell -ArgumentList $verifyArgs -Credential $credential -WorkingDirectory $bundle -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput (Join-Path $root 'state/updater-account-check.log') -RedirectStandardError (Join-Path $root 'state/updater-account-check-error.log')
if ($probe.ExitCode -ne 0) { throw 'Updater Windows-account isolation checks failed.' }
Invoke-UpdaterStep ([pscustomobject]$config) 'permissions' $probeStage
Remove-IsolatedTree $probeStage (Join-Path $root 'staging')
# Initial data is copied, then validated by the isolated updater, never trusted by timestamp alone.
if (-not (Test-Path -LiteralPath (Join-Path $root 'state/current.json'))) {
  $stage = Join-Path $root 'staging/work'
  Remove-IsolatedTree $stage (Join-Path $root 'staging')
  New-Item -ItemType Directory -Path $stage | Out-Null
  Grant-UpdaterStage $stage $updater.SID.Value
  foreach ($name in @('oracle-cards.compact.json','oracle-cards.compact.jsonl','metadata.json','combos.jsonl')) { Copy-Item -LiteralPath (Join-Path $project "data/$name") -Destination (Join-Path $stage $name) }
  Invoke-UpdaterStep ([pscustomobject]$config) 'permissions' $stage
  Invoke-UpdaterStep ([pscustomobject]$config) 'validate' $stage
  Publish-PreparedDataset $stage
  Remove-IsolatedTree $stage (Join-Path $root 'staging')
}
$principalTask = New-ScheduledTaskPrincipal -UserId $identity.User.Value -LogonType Interactive -RunLevel Highest
$logon = New-ScheduledTaskTrigger -AtLogOn -User $identity.User.Value
$logon.Delay = 'PT30S'
$startupSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5)
$refreshSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 90) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 30)
$actionBase = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$bundle/scripts/automation-run.ps1`""
$startup = New-ScheduledTaskAction -Execute $powershell -Argument "$actionBase -Mode Startup" -WorkingDirectory $bundle
$refresh = New-ScheduledTaskAction -Execute $powershell -Argument "$actionBase -Mode Refresh -ForceRefresh" -WorkingDirectory $bundle
Register-ScheduledTask -TaskName 'JankBot Protected Startup' -Action $startup -Trigger $logon -Principal $principalTask -Settings $startupSettings -Description 'Starts the existing restricted JankBot demo after owner sign-in; never runs the web app as administrator.' -Force | Out-Null
Register-ScheduledTask -TaskName 'JankBot Daily Data Refresh' -Action $refresh -Trigger (New-ScheduledTaskTrigger -Daily -At '06:00') -Principal $principalTask -Settings $refreshSettings -Description 'Builds validated snapshots under an isolated non-admin updater with bounded resources; missed runs catch up after sign-in.' -Force | Out-Null
Remove-Item -LiteralPath (Join-Path $root 'state/paused') -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'JankBot Protected Startup'
Write-Output 'Protected automatic hosting installed: after Windows sign-in, daily refresh at 06:00 with catch-up, no wake-from-sleep requirement.'
