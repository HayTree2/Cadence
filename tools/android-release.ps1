# Builds the signed phone APKs without the builder's user folder inside them.
#   powershell -ExecutionPolicy Bypass -File tools\android-release.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
Set-Location $root
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not $env:NDK_HOME) { $env:NDK_HOME = (Get-ChildItem "$env:ANDROID_HOME\ndk" | Sort-Object Name | Select-Object -Last 1).FullName }
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = (Get-ChildItem 'C:\Program Files\Microsoft\jdk-*' | Select-Object -Last 1).FullName }

# The generated project starts with Tauri's own icon.
Copy-Item -Recurse -Force src-tauri\android\res\* src-tauri\gen\android\app\src\main\res

# The generated project starts with Tauri's own icon.
Copy-Item -Recurse -Force src-tauri\android\res\* src-tauri\gen\android\app\src\main\res

# The encoded form, because the project path contains spaces.
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$HOME=~$([char]0x1f)--remap-path-prefix=$root=cadence"
$env:CFLAGS = "-ffile-prefix-map=$HOME=~ -ffile-prefix-map=$($HOME.Replace('\', '/'))=~"
npm run tauri -- android build --apk --split-per-abi --target aarch64 armv7
if ($LASTEXITCODE) { throw 'Build failed' }
