# Cadence

A music player for your own files and YouTube, built with Tauri 2, Rust and Svelte 5.

## Features

- Local library with album art, sorted by album, track number or year, with editable details
- YouTube search for songs, albums, artists and playlists, with no API key needed
- Yearly Wrapped (counts January 1 to December 5, shown from December 6) and an equalizer
- Lyrics from the song's file or LRCLIB, and a weekly top artist, song and album
- Playlists with custom cropped pictures, liked songs and a queue
- Background picture, accent colours, light and dark themes, falling effects
- Right-click menus

## Platforms

| Platform | State |
|---|---|
| Windows | Works. Installer with auto-update. |
| Linux | `.deb` and AppImage in the releases, with auto-update. |
| Android 8+ | APKs with media controls and an in-app update notice. Developed on an emulator. |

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

## Release an update

This builds and publishes Windows and Linux. It needs the private updater signing key in `~/.tauri/cadence-updater.key`, a signed-in GitHub CLI, Ubuntu in WSL, Rust, and Visual Studio 2022 with C++ for the Windows engine. Android APKs are built with `tools\android-release.ps1` and uploaded to the same release.

```powershell
powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 1.3.0 -Notes "What changed"
```

## Note

Cadence is not affiliated with or endorsed by YouTube.

DM me for any suggestions or bugs.

## Last.fm

Scrobbling is built in when `src-tauri/lastfm.keys` holds your own `key=` and `secret=` lines. The file is never committed.
