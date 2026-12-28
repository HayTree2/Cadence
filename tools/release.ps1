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

# Keep this PC's user folder out of the public binary.
# The encoded form, because the project path contains spaces.
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$HOME=~$([char]0x1f)--remap-path-prefix=$root=cadence"
$env:TAURI_SIGNING_PRIVATE_KEY = [IO.File]::ReadAllText($key)
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
npm run tauri -- build --bundles nsis
if ($LASTEXITCODE) { throw 'Build failed' }

$name = "Cadence_${Version}_x64-setup.exe"
$installer = Join-Path $root "src-tauri\target\release\bundle\nsis\$name"
$bytes = [IO.File]::ReadAllBytes((Join-Path $root 'src-tauri\target\release\cadence.exe'))
foreach ($encoding in [Text.Encoding]::ASCII, [Text.Encoding]::Unicode) {
    if ($encoding.GetString($bytes).IndexOf($env:USERNAME, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        throw "The program contains the Windows user name, so it was not published."
    }
}
if ($NoPublish) { Write-Host "Built $installer"; return }

$manifest = Join-Path $root 'src-tauri\target\release\bundle\latest.json'
$json = @{
    version = $Version; notes = $Notes; pub_date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    platforms = @{ 'windows-x86_64' = @{
        signature = [IO.File]::ReadAllText("$installer.sig")
        url = "https://github.com/$repo/releases/download/v$Version/$name"
    } }
} | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText($manifest, $json, $utf8)

& $gh release create "v$Version" $installer $manifest --repo $repo --title "Cadence $Version" --notes $Notes
if ($LASTEXITCODE) { throw 'Publishing failed' }
Write-Host "Published Cadence $Version"
