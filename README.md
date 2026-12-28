# Cadence

A music player for your own files and YouTube, built with Tauri 2, Rust and Svelte 5.

## Features

- Local library with album art, ordered by album and track number
- YouTube search and playlist import, with no API key needed
- Playlists with custom cropped pictures, liked songs and a queue
- Background picture, accent colours, light and dark themes, falling effects
- Keyboard shortcuts and right-click menus

## Platforms

| Platform | State |
|---|---|
| Windows | Works. Installer with auto-update. |
| Linux | `.deb` and AppImage in the releases. Plays local files; YouTube playback does not work yet. No auto-update. |
| Android 8+ | Builds as APKs. Tested on an emulator only. No auto-update. |

## Install on Windows

[Download the latest installer](https://github.com/HayTree2/Cadence-releases/releases).
It is not certified by Microsoft, so Windows may warn you: choose **More info**, then **Run anyway**.

## Build from source

You need Node.js, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
npm install
npm run tauri dev                        # run while developing
npm run tauri -- build --no-bundle       # build the app only
```

For Android, see [src-tauri/android/README.md](src-tauri/android/README.md).

## Linux packages

On Linux, with the Tauri prerequisites installed:

```sh
npm install
npm run tauri -- build --bundles appimage,deb
```

The packages need at least the C library version of the system they are built on or bundle, so build on the oldest system you want to support.

## Release a Windows update

This needs the private updater signing key in `~/.tauri/cadence-updater.key` and a signed-in GitHub CLI.

```powershell
powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 0.2.0 -Notes "What changed"
```

## Note

Cadence is not affiliated with or endorsed by YouTube. Its YouTube features use yt-dlp and
do not follow YouTube's Terms of Service.
