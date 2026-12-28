# Collects the signed release APKs produced by:
#   npx tauri android build --apk
#   npx tauri android build --apk --split-per-abi
# into apk-pack/ (with SHA256SUMS.txt and README.md) and zips the folder.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
$out = Join-Path $root 'apk-pack'
$apkDir = Join-Path $root 'src-tauri\gen\android\app\build\outputs\apk'
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Path $out | Out-Null

$map = [ordered]@{
    'universal\release\app-universal-release.apk' = "Cadence-$version-universal.apk"
    'arm64\release\app-arm64-release.apk'         = "Cadence-$version-arm64-v8a.apk"
    'arm\release\app-arm-release.apk'             = "Cadence-$version-armeabi-v7a.apk"
    'x86_64\release\app-x86_64-release.apk'       = "Cadence-$version-x86_64.apk"
    'x86\release\app-x86-release.apk'             = "Cadence-$version-x86.apk"
}
$lines = @()
foreach ($key in $map.Keys) {
    $src = Join-Path $apkDir $key
    if (-not (Test-Path $src)) { Write-Warning "missing $key"; continue }
    $dst = Join-Path $out $map[$key]
    Copy-Item $src $dst
    $hash = (Get-FileHash $dst -Algorithm SHA256).Hash.ToLower()
    $lines += "$hash  $($map[$key])"
    '{0,-36} {1,6:N1} MB  sha256 {2}...' -f $map[$key], ((Get-Item $dst).Length / 1MB), $hash.Substring(0, 16)
}
Set-Content -Path (Join-Path $out 'SHA256SUMS.txt') -Value $lines -Encoding ascii

$readme = @"
# Cadence $version for Android

Signed release builds. Pick one APK and open it on the phone (allow installing from
this source when prompted):

- Cadence-$version-arm64-v8a.apk - most phones from the last several years (64-bit ARM). Recommended.
- Cadence-$version-armeabi-v7a.apk - older 32-bit ARM phones.
- Cadence-$version-universal.apk - every ABI in one file; use this if unsure.
- Cadence-$version-x86_64.apk / Cadence-$version-x86.apk - emulators and x86 tablets.

Requires Android 8.0 (API 26) or newer. Packages: app.cadence.desktop, version $version.
Signing certificate SHA-256: 71cafa6305e46be196db6fb0c0a06d8d7071fe8226d40049feaf9934257eb770
(keystore: src-tauri/android/cadence-release.jks - keep it to sign future updates).

First launch downloads the current yt-dlp in the background (a few seconds); search
and playback need internet. "Add Folder" opens Android's folder picker; chosen music
is copied into the app's storage, so the original files can stay where they are.
"@
Set-Content -Path (Join-Path $out 'README.md') -Value $readme -Encoding utf8

$zip = Join-Path $root "Cadence-$version-android-apk-pack.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
"pack: $out"
"zip:  $zip ($([Math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)"
