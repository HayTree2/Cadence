fn main() {
    // Last.fm's key and secret stay out of the repository. Without the file there is no Last.fm.
    println!("cargo:rerun-if-changed=lastfm.keys");
    for line in std::fs::read_to_string("lastfm.keys").unwrap_or_default().lines() {
        if let Some((name, value)) = line.trim_start_matches('\u{feff}').split_once('=') {
            let value = value.trim();
            if !value.is_empty() {
                println!("cargo:rustc-env=LASTFM_{}={value}", name.trim().to_uppercase());
            }
        }
    }
    // The Android sources live in the repo so they survive regenerating gen/android.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        let dst = std::path::Path::new("gen/android/app/src/main/java/app/cadence/desktop");
        for name in ["YtdlPlugin.kt", "MainActivity.kt", "MediaService.kt"] {
            let src = std::path::Path::new("android").join(name);
            println!("cargo:rerun-if-changed=android/{name}");
            if src.exists() {
                let _ = std::fs::create_dir_all(dst);
                let _ = std::fs::copy(src, dst.join(name));
            }
        }
        declare_media_service();
    }
    tauri_build::build();
}

/// The generated manifest is not in the repository, so the media service is added to it here.
fn declare_media_service() {
    let path = "gen/android/app/src/main/AndroidManifest.xml";
    let Ok(manifest) = std::fs::read_to_string(path) else { return };
    if manifest.contains(".MediaService") {
        return;
    }
    let permissions = ["FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "WAKE_LOCK"]
        .map(|p| format!("<uses-permission android:name=\"android.permission.{p}\" />\n    "))
        .concat();
    let service = "    <service android:name=\".MediaService\" android:exported=\"false\" android:foregroundServiceType=\"mediaPlayback\" />\n    </application>";
    let changed = manifest
        .replacen("<application", &format!("{permissions}<application"), 1)
        .replacen("</application>", service, 1);
    let _ = std::fs::write(path, changed);
}
