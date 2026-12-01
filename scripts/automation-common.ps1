$ErrorActionPreference = "Stop"
$automationRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$bundle = Split-Path -Parent $PSScriptRoot
$windows = [Environment]::GetFolderPath("Windows")
$env:SystemRoot = $windows
$env:PSModulePath = Join-Path $windows "System32/WindowsPowerShell/v1.0/Modules"
. (Join-Path $PSScriptRoot "process-environment.ps1")
Clear-DemoProcessEnvironment

function Assert-PlainTree([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { throw "Required maintenance path is missing." }
  $items = @((Get-Item -LiteralPath $Path -Force)) + @(Get-ChildItem -LiteralPath $Path -Force -Recurse)
  if ($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) { throw "Linked maintenance paths are forbidden." }
}
function Remove-IsolatedTree([string]$Path, [string]$Parent) {
  $absolute = [IO.Path]::GetFullPath($Path)
  $expected = [IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
  if (-not $absolute.StartsWith($expected, [StringComparison]::OrdinalIgnoreCase) -or $absolute -eq $expected.TrimEnd('\')) { throw "Unsafe maintenance cleanup path." }
  if (Test-Path -LiteralPath $absolute) { Assert-PlainTree $absolute; Remove-Item -LiteralPath $absolute -Recurse -Force }
}
function Write-AtomicJson([string]$Path, $Value) {
  $Value | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath "$Path.tmp" -Encoding UTF8
  Protect-ControlFile "$Path.tmp"
  if (Test-Path -LiteralPath $Path) { [IO.File]::Replace("$Path.tmp",$Path,[System.Management.Automation.Language.NullString]::Value) }
  else { [IO.File]::Move("$Path.tmp",$Path) }
}
function Protect-ControlFile([string]$Path, [string]$ReadSid = '') {
  $acl = [Security.AccessControl.FileSecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
  foreach ($sid in @('S-1-5-18','S-1-5-32-544')) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','Allow')) }
  if ($ReadSid) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($ReadSid),'ReadAndExecute','Allow')) }
  Set-Acl -LiteralPath $Path -AclObject $acl
}
function Grant-UpdaterStage([string]$Path, [string]$Sid) {
  $parent = [IO.Path]::GetFullPath((Join-Path $automationRoot 'staging')).TrimEnd('\') + '\'
  if (-not ([IO.Path]::GetFullPath($Path)).StartsWith($parent,[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid updater staging path.' }
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
  foreach ($value in @(@{Sid='S-1-5-18';Rights='FullControl'},@{Sid='S-1-5-32-544';Rights='FullControl'},@{Sid=$Sid;Rights='Modify'})) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($value.Sid),$value.Rights,'ContainerInherit,ObjectInherit','None','Allow'))
  }
  Set-Acl -LiteralPath $Path -AclObject $acl
}
function Write-MaintenanceLog([string]$Message) {
  $file = Join-Path $automationRoot "state/automation.log"
  if ((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file).Length -gt 1048576) { Move-Item -LiteralPath $file -Destination "$file.previous" -Force }
  Add-Content -LiteralPath $file -Value "$([DateTime]::UtcNow.ToString('o')) $Message"
}
function Get-AutomationConfig {
  $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "The trusted maintenance controller requires elevation." }
  $config = Get-Content -LiteralPath (Join-Path $automationRoot "config.json") -Raw | ConvertFrom-Json
  if ($config.OwnerSid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $config.Version -ne 1) { throw "Maintenance owner mismatch." }
  $manifest = Get-Content -LiteralPath (Join-Path $automationRoot "bundle-manifest.json") -Raw | ConvertFrom-Json
  foreach ($entry in $manifest) {
    if ($entry.Path -notmatch '^[A-Za-z0-9_./-]+$' -or $entry.Path.Contains('..') -or $entry.Sha256 -cnotmatch '^[a-f0-9]{64}$') { throw "Invalid maintenance code manifest." }
    $file = Join-Path $bundle $entry.Path
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $entry.Sha256) { throw "Installed maintenance code changed; reinstall explicitly." }
  }
  if ((Get-FileHash -LiteralPath $config.NodeExe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $config.NodeSha256) { throw "Node executable changed; reinstall maintenance explicitly." }
  foreach ($executable in @($config.NodeExe,$config.TailscaleExe)) {
    $acl = Get-Acl -LiteralPath $executable
    $trusted = @('S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) { throw 'A maintenance executable has an untrusted owner.' }
    $write = [Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::Delete -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership
    foreach ($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
      if ($rule.AccessControlType -eq 'Allow' -and ($rule.FileSystemRights -band $write) -and $rule.IdentityReference.Value -notin $trusted) { throw 'A maintenance executable is writable outside administrators/system.' }
    }
  }
  $env:PATH = @((Join-Path $windows "System32"), $windows, (Join-Path $windows "System32/WindowsPowerShell/v1.0"), (Split-Path -Parent $config.NodeExe), (Split-Path -Parent $config.TailscaleExe)) -join ';'
  return $config
}
function New-MaintenanceMutex {
  $security = [Security.AccessControl.MutexSecurity]::new()
  foreach ($sid in @('S-1-5-18','S-1-5-32-544')) {
    $security.AddAccessRule([Security.AccessControl.MutexAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid), 'FullControl', 'Allow'))
  }
  $created = $false
  return [Threading.Mutex]::new($false, 'Global\JankBotProtectedMaintenance', [ref]$created, $security)
}
function Enter-MaintenanceMutex($Mutex) {
  try { return $Mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { return $true }
}
function Get-CurrentDataset([switch]$Verify) {
  $reference = Get-Content -LiteralPath (Join-Path $automationRoot "state/current.json") -Raw | ConvertFrom-Json
  if ($reference.Id -cnotmatch '^[a-f0-9]{32}$') { throw "Invalid installed dataset reference." }
  $directory = Join-Path $automationRoot "datasets/$($reference.Id)"
  if ($Verify) {
    Assert-PlainTree $directory
    $report = Get-Content -LiteralPath (Join-Path $directory 'validation.json') -Raw | ConvertFrom-Json
    foreach ($name in @('oracle-cards.compact.json','oracle-cards.compact.jsonl','metadata.json','combos.jsonl')) {
      $file = Get-Item -LiteralPath (Join-Path $directory $name)
      if ($file.Length -ne $report.files.$name.bytes -or (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $report.files.$name.sha256) { throw 'Installed snapshot failed its saved validation hashes.' }
    }
  }
  $metadata = Get-Content -LiteralPath (Join-Path $directory "metadata.json") -Raw | ConvertFrom-Json
  return [pscustomobject]@{Id=$reference.Id;Directory=$directory;Metadata=$metadata}
}
function Invoke-UpdaterStep($Config, [string]$Step, [string]$Stage) {
  if ((Get-FileHash -LiteralPath $Config.NodeExe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Config.NodeSha256) { throw 'Node changed; reinstall maintenance before running another updater step.' }
  $previousTemp = $env:TEMP
  $previousTmp = $env:TMP
  $credential = Import-Clixml -LiteralPath (Join-Path $Config.PrivateDir "maintenance-account.xml")
  $account = Get-LocalUser -Name $Config.UpdaterName
  if ($account.SID.Value -ne $Config.UpdaterSid -or $credential.UserName -ne "$env:COMPUTERNAME\$($Config.UpdaterName)") { throw "Updater identity changed." }
  if (Get-LocalGroupMember -SID ([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')) | Where-Object SID -eq $account.SID) { throw "Updater must not be an administrator." }
  $env:DATA_DIR = $Stage
  $env:TEMP = Join-Path $Stage "temp"
  $env:TMP = $env:TEMP
  New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
  $arguments = @('--permission','--disable-proto=throw','--max-old-space-size=768',"`"--allow-fs-read=$bundle`"", "`"--allow-fs-read=$Stage`"", "`"--allow-fs-write=$Stage`"",'"scripts/maintenance-worker.js"', $Step, "`"$Stage`"")
  $job = [MaintenanceJob]::Create(1024, 10, 1)
  $child = $null
  $log = Join-Path $automationRoot "state/worker-$Step.log"
  $errorLog = Join-Path $automationRoot "state/worker-$Step-error.log"
  try {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $Config.NodeExe
    $info.Arguments = $arguments -join ' '
    $info.WorkingDirectory = $bundle
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $info.UserName = $Config.UpdaterName
    $info.Domain = $env:COMPUTERNAME
    $info.Password = $credential.Password
    $info.LoadUserProfile = $false
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables.Clear()
    $environment = @{SystemRoot=$windows;WINDIR=$windows;TEMP=$env:TEMP;TMP=$env:TMP;USERPROFILE=$env:TEMP;LOCALAPPDATA=$env:TEMP;APPDATA=$env:TEMP;PATH=$env:PATH;OS='Windows_NT'}
    foreach ($entry in $environment.GetEnumerator()) { $info.EnvironmentVariables[$entry.Key] = $entry.Value }
    $child = [Diagnostics.Process]::new()
    $child.StartInfo = $info
    if (-not $child.Start()) { throw 'Updater process could not start.' }
    [MaintenanceJob]::Attach($job, $child.Handle)
    $stdout = [MaintenanceJob]::Capture($child.StandardOutput,$log)
    $stderr = [MaintenanceJob]::Capture($child.StandardError,$errorLog)
    $deadline = [DateTime]::UtcNow.AddMinutes(15)
    while (-not $child.WaitForExit(2000)) {
      if ([DateTime]::UtcNow -gt $deadline) { throw "Updater step timed out." }
      if ($stdout.IsFaulted -or $stderr.IsFaulted) { throw 'Updater output capture failed.' }
      $bytes = (Get-ChildItem -LiteralPath $Stage -File -Recurse | Measure-Object Length -Sum).Sum
      if ($bytes -gt 2147483648 -or (Get-Item -LiteralPath $log).Length -gt 4194304 -or (Get-Item -LiteralPath $errorLog).Length -gt 4194304) { throw "Updater disk/output limit exceeded." }
    }
    [void]($stdout.GetAwaiter().GetResult())
    [void]($stderr.GetAwaiter().GetResult())
    if ($child.ExitCode -ne 0) { throw "Updater step $Step failed; inspect its protected log." }
  } finally {
    [MaintenanceJob]::CloseHandle($job) | Out-Null
    Remove-Item -LiteralPath Env:DATA_DIR -ErrorAction SilentlyContinue
    $env:TEMP = $previousTemp
    $env:TMP = $previousTmp
  }
}
function Publish-PreparedDataset([string]$Stage) {
  $report = Get-Content -LiteralPath (Join-Path $Stage 'validation.json') -Raw | ConvertFrom-Json
  $names = @('oracle-cards.compact.json','oracle-cards.compact.jsonl','metadata.json','combos.jsonl')
  if ($report.version -ne 1 -or @($report.files.PSObject.Properties).Count -ne 4 -or ([DateTime]::UtcNow - [DateTime]::Parse($report.validatedAt).ToUniversalTime()).TotalMinutes -gt 30) { throw "Invalid snapshot validation report." }
  $id = [Guid]::NewGuid().ToString('N')
  $destination = Join-Path $automationRoot "datasets/$id"
  New-Item -ItemType Directory -Path $destination | Out-Null
  foreach ($name in $names) {
    $entry = $report.files.$name
    if ($entry.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $entry.bytes -lt 2 -or $entry.bytes -gt 536870912) { throw "Invalid validated snapshot manifest." }
    $source = Join-Path $Stage $name
    if ((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked snapshot file." }
    Copy-Item -LiteralPath $source -Destination (Join-Path $destination $name)
    $copy = Get-Item -LiteralPath (Join-Path $destination $name)
    Protect-ControlFile $copy.FullName
    if ($copy.Length -ne $entry.bytes -or (Get-FileHash -LiteralPath $copy.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $entry.sha256) { throw "Snapshot changed during promotion." }
  }
  $previous = $null
  if (Test-Path -LiteralPath (Join-Path $automationRoot "state/current.json")) { $previous = (Get-CurrentDataset).Id }
  Write-AtomicJson (Join-Path $destination 'validation.json') $report
  Write-AtomicJson (Join-Path $automationRoot 'state/current.json') @{Id=$id;Previous=$previous}
  foreach ($folder in Get-ChildItem -LiteralPath (Join-Path $automationRoot 'datasets') -Directory) {
    if ($folder.Name -notin @($id,$previous)) { Remove-IsolatedTree $folder.FullName (Join-Path $automationRoot 'datasets') }
  }
  Write-MaintenanceLog "Validated dataset promoted: $($report.cardCount) cards; $($report.comboCount) combos."
}
function Update-PreparedDataset($Config) {
  $stage = Join-Path $automationRoot 'staging/work'
  Remove-IsolatedTree $stage (Join-Path $automationRoot 'staging')
  New-Item -ItemType Directory -Path $stage | Out-Null
  Grant-UpdaterStage $stage $Config.UpdaterSid
  $drive = Get-PSDrive -Name ([IO.Path]::GetPathRoot($stage).TrimEnd(':\'))
  if ($drive.Free -lt 10737418240) { throw "At least 10 GiB free disk space is required for refresh." }
  foreach ($step in @('permissions','refresh','enrich','zones','combos','validate')) {
    Write-MaintenanceLog "Isolated update step: $step."
    Invoke-UpdaterStep $Config $step $stage
  }
  Assert-PlainTree $stage
  Publish-PreparedDataset $stage
  Remove-IsolatedTree $stage (Join-Path $automationRoot 'staging')
}
