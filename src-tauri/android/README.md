# Android setup

Cadence calls yt-dlp for search, stream resolution and playback. Android has no
standalone `yt-dlp.exe`, so the app bundles the Python build through
[youtubedl-android](https://github.com/yausername/youtubedl-android) and reaches it
through a small Kotlin Tauri plugin (`YtdlPlugin.kt` in this folder).

The Rust bridge (`src-tauri/src/ytdl.rs`) and the Kotlin plugin are already wired in.
These are the one-time project steps:

1. Install JDK 17+, the Android SDK (platform 34+) and an NDK, then set
   `ANDROID_HOME` and `NDK_HOME` (and `JAVA_HOME` if Java 17+ is not the default).
   Rust targets are added by the Tauri CLI.
2. Generate the Android project once:

   ```
   npx tauri android init
   ```

3. In `src-tauri/gen/android/app/build.gradle.kts`, add the library to `dependencies`:

   ```kotlin
   implementation("io.github.junkfood02.youtubedl-android:library:0.18.1")
   ```

   (`:ffmpeg:0.18.1` is only needed for merging downloads; streaming does not
   need it.)

4. In `src-tauri/gen/android/app/src/main/AndroidManifest.xml`, add
   `android:extractNativeLibs="true"` to the `<application>` tag.

   Also add `packaging { jniLibs.useLegacyPackaging = true }` inside `android { }`
   in `build.gradle.kts`. The minimum Android version is 8.0 (API 26), set in
   `tauri.conf.json`, because the audio engine needs AAudio.

5. Run it:

   ```
   npx tauri android dev
   ```

`build.rs` copies `YtdlPlugin.kt` and `MainActivity.kt` into
`gen/android/app/src/main/java/app/cadence/desktop/` on every Android build, so a
regenerated `gen/android` only needs the Gradle and manifest edits again.

At launch the plugin refreshes yt-dlp from its stable GitHub release in the
background (falling back to the version bundled with youtubedl-android when offline),
mirroring the desktop build's auto-download of the current yt-dlp. This matters: the
bundled snapshot resolves streams through an old client whose URLs some googlevideo
edge nodes reject for Chrome's open-ended range request, which WebView surfaces as
"Format error / no supported source".

## How playback works on Android

- Audio is resolved by yt-dlp and played through the native rodio player, like local
  files; no YouTube player runs, so no ads. Session cache: each song's audio is downloaded
  once per run into `<cache>/audio/<id>.m4a` (bounded-range HTTP GET from Rust, so the
  flaky open-range edge nodes don't matter) and played from that file. The WebView
  `<audio>`+blob path remains a fallback if caching or native playback fails. The cache is wiped at process start,
  on normal exit and whenever the page reloads (`reset_audio_cache` from
  `Playback.init`), and capped at 40 songs (least recently used evicted). Only the
  tiny `streams.json` URL cache outlives a restart. yt-dlp is asked for the `visionos` client directly (`FAST_CLIENT`
  in `youtube.rs`): its default client order takes ~15 s per song on an emulator
  (tv_samsung only offers HLS, then visionos), while visionos resolves in ~4 s. The
  default order is kept as an automatic fallback.
- Speed: resolved URLs are cached in memory and in `streams.json` (valid until the
  URL's `expire=` time), concurrent lookups of one id share a single yt-dlp run, and
  while a song plays the next three YouTube entries are resolved and downloaded. A
  saved playlist, Liked Songs or All Tracks warms its first 3 YouTube tracks shortly
  after it is opened (debounced `$effect` in `App.svelte` → `Playback.warm`).
  Measured on the emulator: cold tap ~4 s resolve + ~1–2 s download + local start;
  playlist Play / Next / replay start in under a second. The plugin also warms
  yt-dlp at launch and lets yt-dlp cache its player code (`--cache-dir`).
- Playback resilience: the native player avoids WebView audio interruptions during app
  switches. In the `<audio>` fallback, if `play()` is refused because the tap's activation
  expired while resolving, the track stays loaded and Play just retries; a stalled stream
  is logged with its media state and nudged/re-resolved; a URL rejected by its edge node
  (403 shows up as a format error) is re-resolved up to twice.
- Opening the video view resolves a video-only stream and plays it as a muted
  `<video>` kept in step with the audio (no ads). If that fails it falls back to
  the official embed.
- Local library: **Add Folder** opens Android's system folder picker (Storage Access
  Framework). Picked folders and their audio files are mirrored into app storage
  (`files/music/<folder>-<hash>/â€¦`) by `YtdlPlugin.kt`, and the returned paths are
  handed to the normal scanner, so tags, cover art, search, sorting and the native
  player all behave as on desktop. **Rescan** re-copies every remembered folder
  first (new or resized files), so added songs appear. **Add music to this playlist**
  uses a multi-file audio picker that mirrors the chosen files into
  `files/music/picked/`. Removing a folder from the app does not delete its mirror;
  uninstalling does.

## Release APK / signing

- Keystore: `src-tauri/android/cadence-release.jks` (alias `cadence`, PKCS12), with its
  passwords in `src-tauri/android/keystore.properties`. Keep both: Android only lets an
  update install over the same app if it is signed with the same key.
- `src-tauri/gen/android/app/build.gradle.kts` reads those files for the `release`
  signing config (paths relative to the generated project: `../../android/...`).
- R8 shrinking is turned off in release (`optimization { enable = false }`):
  youtubedl-android maps yt-dlp's JSON with Jackson reflection, which R8 breaks with
  `class ... is not a concrete class` at launch.
- Build the pack from the repo root (JDK 17, Android SDK + NDK env vars set):

  ```
  npx tauri android build --apk                     # universal release APK
  npx tauri android build --apk --split-per-abi     # per-ABI release APKs
  ```

  Outputs land in `src-tauri/gen/android/app/build/outputs/apk/<abi>/release/`. The
  collected, checksummed copies are in the top-level `apk-pack/` folder; rebuild it
  with `tools/pack-apk.ps1`.
