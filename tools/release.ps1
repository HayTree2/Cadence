# Builds the signed Windows installer and publishes it, so installed copies offer the update.
#   powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 0.2.0 -Notes "What changed"
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version, [string]$Notes = "Cadence $Version", [switch]$NoPublish)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$repo = 'HayTree2/Cadence-releases'
$gh = 'C:\Program Files\GitHub CLI\gh.exe'
$key = "$HOME\.tauri\cadence-updater.key"
if (-not (Test-Path $key)) { throw "Signing key not found: $key. Restore it from your backup; a new key cannot update installed copies." }
Set-Location $root

$utf8 = New-Object System.Text.UTF8Encoding $false
foreach ($edit in @(@('src-tauri\tauri.conf.json', '("version":")[^"]+(")'), @('src-tauri\Cargo.toml', '(?m)^(version = ")[^"]+(")'))) {
    $path = Join-Path $root $edit[0]
    $text = [IO.File]::ReadAllText($path)
    [IO.File]::WriteAllText($path, ([regex]$edit[1]).Replace($text, "`${1}$Version`${2}", 1), $utf8)
}

$env:TAURI_SIGNING_PRIVATE_KEY = [IO.File]::ReadAllText($key)
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
# A test setting that unlocks Wrapped early must never reach a published build.
$env:VITE_WRAPPED_TEST = $null
npm run build
if ($LASTEXITCODE) { throw 'Build failed' }
# Windows gets the C++ engine (native/). Tauri only packs and signs it, and looks for it where its own would be.
node native/build.mjs
if ($LASTEXITCODE) { throw 'Build failed' }
$program = Join-Path $root 'src-tauri\target\release\cadence.exe'
New-Item -ItemType Directory -Force (Split-Path $program) | Out-Null
Copy-Item (Join-Path $root 'native\build\Cadence.exe') $program -Force
npm run tauri -- bundle --bundles nsis
if ($LASTEXITCODE) { throw 'Packing failed' }

$name = "Cadence_${Version}_x64-setup.exe"
$installer = Join-Path $root "src-tauri\target\release\bundle\nsis\$name"
$bytes = [IO.File]::ReadAllBytes($program)
foreach ($encoding in [Text.Encoding]::ASCII, [Text.Encoding]::Unicode) {
    if ($encoding.GetString($bytes).IndexOf($env:USERNAME, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        throw "The program contains the Windows user name, so it was not published."
    }
}
# Linux is built in Ubuntu (WSL), then signed here so the key never leaves Windows.
$linux = Join-Path $root 'src-tauri\target\linux'
$script = (wsl.exe -d Ubuntu -u root -- wslpath -a ($root -replace '\\', '/')).Trim()
wsl.exe -d Ubuntu -u root -- bash "$script/tools/linux-build.sh" "$script" $Version
if ($LASTEXITCODE) { throw 'Linux build failed' }
$appimage = Join-Path $linux "Cadence_${Version}_amd64.AppImage"
$deb = Join-Path $linux "Cadence_${Version}_amd64.deb"
foreach ($file in $appimage, $deb) {
    Remove-Item "$file.sig" -ErrorAction SilentlyContinue
    npm run tauri -- signer sign --app-version $Version $file
    if ($LASTEXITCODE -or -not (Test-Path "$file.sig")) { throw "Signing failed: $file" }
}
if ($NoPublish) { Write-Host "Built $installer, $appimage and $deb"; return }

$manifest = Join-Path $root 'src-tauri\target\release\bundle\latest.json'
$json = @{
    version = $Version; notes = $Notes; pub_date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    platforms = @{ 'windows-x86_64' = @{
        signature = [IO.File]::ReadAllText("$installer.sig")
        url = "https://github.com/$repo/releases/download/v$Version/$name"
    }
    'linux-x86_64-appimage' = @{
        signature = [IO.File]::ReadAllText("$appimage.sig")
        url = "https://github.com/$repo/releases/download/v$Version/Cadence_${Version}_amd64.AppImage"
    }
    'linux-x86_64-deb' = @{
        signature = [IO.File]::ReadAllText("$deb.sig")
        url = "https://github.com/$repo/releases/download/v$Version/Cadence_${Version}_amd64.deb"
    } }
} | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText($manifest, $json, $utf8)

& $gh release create "v$Version" $installer $appimage $deb $manifest --repo $repo --title "Cadence $Version" --notes $Notes
if ($LASTEXITCODE) { throw 'Publishing failed' }
Write-Host "Published Cadence $Version"
