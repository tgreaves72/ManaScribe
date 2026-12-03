param([switch]$IncludeQuotaSeed)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$output = Join-Path $root ".runtime/cloud-package-$stamp"
$backend = Join-Path $output 'backend'
$gateway = Join-Path $output 'gateway'
New-Item -ItemType Directory -Path $backend, $gateway | Out-Null

$sourceFiles = @('package.json')
$assets = @('index.html', 'styles.css', 'app.js', 'storage.js', 'access.js', 'auth-provider.js', 'deck-io.js', 'conversation.js', 'paths.js', 'credits.txt',
    'art-command-tower.jpg', 'art-krenko-foundations.jpg', 'art-jace-lorwyn.jpg', 'card-teysa.jpg', 'card-yarok.jpg', 'card-niv.jpg', 'font-cinzel.ttf', 'font-cinzel-license.txt', 'icon-gem.svg')
$assets += @('guest-access.js', 'guest-storage.js', 'workspace-import.js', 'account-import.js', 'deck-library.js', 'card-mechanics.js', 'request.js', 'emblem-jeweled-lotus.svg', 'art-ajani.jpg')
$assets += Get-ChildItem -LiteralPath (Join-Path $root 'public/mana') -File -Filter '*.svg' | ForEach-Object { "mana/$($_.Name)" }
$assets += @('send', 'log-out', 'download', 'pencil-line', 'plus', 'x', 'trash-2', 'check', 'layers', 'book-open', 'undo-2', 'redo-2', 'upload', 'sun', 'arrow-left', 'arrow-right', 'refresh-cw') | ForEach-Object { "icon-$_.svg" }
$sourceFiles += $assets | ForEach-Object { "public/$_" }
$sourceFiles += @('refresh-hostinger.sh') | ForEach-Object { "scripts/$_" }
$manifest = @()
foreach ($relative in $sourceFiles) {
    $source = [IO.Path]::GetFullPath((Join-Path $root $relative))
    if (-not $source.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe package input.' }
    $item = Get-Item -LiteralPath $source
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked files are not packaged.' }
    $destination = Join-Path $backend $relative
    New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination
    if ([IO.Path]::GetExtension($destination) -eq '.sh') { [IO.File]::WriteAllText($destination, ([IO.File]::ReadAllText($destination).Replace("`r`n", "`n")), [Text.UTF8Encoding]::new($false)) }
}
$packagePath = Join-Path $backend 'package.json'
$package = Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
$package.scripts = [pscustomobject]@{ start = 'node cloud.cjs'; 'data:cloud' = 'sh scripts/refresh-hostinger.sh' }
$package.dependencies = [pscustomobject]@{}
$package.devDependencies = [pscustomobject]@{}
[IO.File]::WriteAllText($packagePath, ($package | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
& node (Join-Path $root 'scripts/bundle-cloud.js') $backend
if ($LASTEXITCODE -ne 0) { throw 'Cloud bundling failed.' }
& node (Join-Path $root 'scripts/package-firebase.js') $backend
if ($LASTEXITCODE -ne 0) { throw 'Firebase configuration packaging failed.' }
& node (Join-Path $root 'scripts/version-cloud-assets.js') (Join-Path $backend 'public')
if ($LASTEXITCODE -ne 0) { throw 'Cloud asset versioning failed.' }
foreach ($name in @('.htaccess', 'gateway.php')) {
    Copy-Item -LiteralPath (Join-Path $root "deploy/hostinger/$name") -Destination (Join-Path $gateway $name)
}
if ($IncludeQuotaSeed) {
    $seed = Join-Path $backend 'deploy-seed'
    New-Item -ItemType Directory -Path $seed | Out-Null
    foreach ($name in @('access.json', 'demo-usage.json')) { Copy-Item -LiteralPath (Join-Path $root ".runtime/hostinger-seed/$name") -Destination (Join-Path $seed $name) }
}
foreach ($directory in @($backend, $gateway)) {
    Get-ChildItem -LiteralPath $directory -File -Recurse | ForEach-Object {
        $manifest += [pscustomobject]@{ file = $_.FullName.Substring($output.Length + 1).Replace('\', '/'); bytes = $_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
}
[IO.File]::WriteAllText((Join-Path $output 'manifest.json'), ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($backend, (Join-Path $output 'manascribe-backend.zip'))
[IO.Compression.ZipFile]::CreateFromDirectory($gateway, (Join-Path $output 'manascribe-gateway.zip'))
Write-Output "Prepared reviewed-source packages in $output"
Write-Output 'Only validated Firebase public web identifiers are included. No private API keys, account records, card data or Git files were included. A quota seed is included only when explicitly requested.'
