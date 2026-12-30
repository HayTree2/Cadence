//! Android cannot update itself, so it asks the releases page whether there is a newer Cadence
//! and offers its APK. Windows and Linux use the signed updater instead.
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

const RELEASES: &str = "https://github.com/HayTree2/Cadence-releases/releases";

fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.split('.').map(|p| p.parse().ok());
    let all = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(all)
}

/// The APK built for this phone's processor, or the release page for any other.
fn download(version: &str, arch: &str) -> String {
    let abi = match arch {
        "aarch64" => "arm64-v8a",
        "arm" => "armeabi-v7a",
        _ => return format!("{RELEASES}/latest"),
    };
    format!("{RELEASES}/download/v{version}/Cadence-{version}-{abi}.apk")
}

/// The newer version's number, if the latest release is newer than this app.
#[tauri::command]
pub async fn newer_version(app: AppHandle) -> Result<Option<String>, String> {
    let current = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        #[allow(deprecated)] // ring, as for audio downloads
        let _ = rustls::crypto::ring::default_provider().install_default();
        let text = ureq::get(format!("{RELEASES}/latest/download/latest.json"))
            .config()
            .timeout_global(Some(Duration::from_secs(15)))
            .build()
            .header("User-Agent", "Cadence")
            .call()
            .and_then(|mut r| r.body_mut().read_to_string())
            .map_err(|e| e.to_string())?;
        let latest: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let version = latest["version"].as_str().unwrap_or_default();
        Ok(match (numbers(version), numbers(&current)) {
            (Some(new), Some(old)) if new > old => Some(version.to_string()),
            _ => None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens the download in the phone's browser.
#[tauri::command]
pub fn download_update(app: AppHandle, version: String) -> Result<(), String> {
    numbers(&version).ok_or("Not a version number")?;
    app.opener()
        .open_url(download(&version, std::env::consts::ARCH), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions_and_picks_the_apk() {
        assert!(numbers("1.10.0") > numbers("1.9.3"));
        assert_eq!(numbers("1.2"), None);
        assert!(download("1.2.0", "aarch64").ends_with("/v1.2.0/Cadence-1.2.0-arm64-v8a.apk"));
        assert!(download("1.2.0", "x86_64").ends_with("/latest"));
    }
}
