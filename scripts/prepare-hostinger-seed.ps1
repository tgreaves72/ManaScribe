$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$target = [IO.Path]::GetFullPath((Join-Path $root '.runtime/hostinger-seed'))
if (-not $target.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid private seed target.' }
New-Item -ItemType Directory -Path $target -Force | Out-Null
$private = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'JankBotEmployerDemo'
Copy-Item -LiteralPath (Join-Path $private 'config/demo-access.json') -Destination (Join-Path $target 'access.json')
Copy-Item -LiteralPath (Join-Path $private 'state/demo-usage.json') -Destination (Join-Path $target 'demo-usage.json')
$report = @('access.json', 'demo-usage.json') | ForEach-Object { [pscustomobject]@{ file = $_; sha256 = (Get-FileHash -LiteralPath (Join-Path $target $_) -Algorithm SHA256).Hash.ToLowerInvariant() } }
$report | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $target 'hashes.json') -Encoding ASCII
Write-Output 'Captured only the existing hashed access policy and quota counters. No API keys, Firebase accounts, or saved decks were copied.'
