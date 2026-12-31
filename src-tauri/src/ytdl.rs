//! Bridge to the app's Android half (`src-tauri/android/YtdlPlugin.kt`).
//! It runs the yt-dlp bundled by youtubedl-android (Android has no standalone binary)
//! and mirrors folders/files picked through the Storage Access Framework into app
//! storage, so the scanner and player can treat them as ordinary paths. On other
//! platforms the commands exist but report that they are Android-only.
use serde::{de::DeserializeOwned, Deserialize, Serialize};
#[cfg(target_os = "android")]
use std::sync::OnceLock;
#[cfg(target_os = "android")]
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
#[cfg(target_os = "android")]
use tauri::Wry;

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct Request {
    args: Vec<String>,
}

#[derive(Serialize)]
struct Empty {}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct Reply {
    out: String,
}

#[derive(Deserialize)]
struct PathReply {
    path: String,
}

#[derive(Deserialize)]
struct PathsReply {
    paths: Vec<String>,
}

#[derive(Deserialize)]
struct FilesReply {
    files: Vec<String>,
}

#[cfg(target_os = "android")]
static HANDLE: OnceLock<PluginHandle<Wry>> = OnceLock::new();

#[cfg(target_os = "android")]
pub fn init() -> TauriPlugin<Wry> {
    Builder::new("cadence-ytdl")
        .setup(|_app, api| {
            let handle = api.register_android_plugin("app.cadence.desktop", "YtdlPlugin")?;
            let _ = HANDLE.set(handle);
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
fn call<T: DeserializeOwned>(method: &str, payload: impl Serialize) -> Result<T, String> {
    let handle = HANDLE.get().ok_or("Android bridge is not ready")?;
    handle
        .run_mobile_plugin(method, payload)
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "android"))]
fn call<T: DeserializeOwned>(_method: &str, _payload: impl Serialize) -> Result<T, String> {
    Err("Only available on Android".into())
}

/// Runs yt-dlp with `args` (the target URL is the final argument) and returns its stdout.
#[cfg(target_os = "android")]
pub fn run(args: &[&str]) -> Result<Vec<u8>, String> {
    let reply: Reply = call(
        "execute",
        Request {
            args: args.iter().map(|a| a.to_string()).collect(),
        },
    )?;
    Ok(reply.out.into_bytes())
}

/// Lets the user pick a music folder (system folder picker) and returns the mirrored
/// folder's path inside app storage.
#[tauri::command]
pub async fn pick_folder() -> Result<String, String> {
    call::<PathReply>("pickFolder", Empty {}).map(|r| r.path)
}

/// Re-copies all folders the user has added, so a rescan sees new songs.
#[tauri::command]
pub async fn sync_folders() -> Result<Vec<String>, String> {
    call::<PathsReply>("syncFolders", Empty {}).map(|r| r.paths)
}

/// Lets the user pick audio files and returns the mirrored paths in app storage.
#[tauri::command]
pub async fn pick_files() -> Result<Vec<String>, String> {
    call::<FilesReply>("pickFiles", Empty {}).map(|r| r.files)
}

/// Draws the clock, battery and gesture bar dark, for a light page, or light.
#[tauri::command]
pub async fn bars(light: bool) -> Result<(), String> {
    call::<serde_json::Value>("bars", serde_json::json!({ "light": light })).map(|_| ())
}

/// Leaves the app as the home button would, so the music keeps playing.
#[tauri::command]
pub async fn to_back() -> Result<(), String> {
    call::<serde_json::Value>("toBack", Empty {}).map(|_| ())
}

/// Puts the Wrapped picture (a base64 PNG) in the phone's gallery.
#[tauri::command]
pub async fn save_to_gallery(name: String, data: String) -> Result<(), String> {
    call::<serde_json::Value>(
        "savePicture",
        serde_json::json!({ "name": name, "data": data }),
    )
    .map(|_| ())
}

/// Shows what is playing in Android's media controls.
#[tauri::command]
pub async fn now_playing(info: serde_json::Value) -> Result<(), String> {
    call::<serde_json::Value>("nowPlaying", info).map(|_| ())
}
