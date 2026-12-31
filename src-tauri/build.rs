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
    let Ok(before) = std::fs::read_to_string(path) else { return };
    let mut manifest = before.clone();
    for name in ["FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "WAKE_LOCK", "VIBRATE"] {
        let line = format!("<uses-permission android:name=\"android.permission.{name}\" />");
        if !manifest.contains(&line) {
            manifest = manifest.replacen("<application", &format!("{line}\n    <application"), 1);
        }
    }
    if !manifest.contains(".MediaService") {
        let service = "    <service android:name=\".MediaService\" android:exported=\"false\" android:foregroundServiceType=\"mediaPlayback\" />\n    </application>";
        manifest = manifest.replacen("</application>", service, 1);
    }
    if manifest != before {
        let _ = std::fs::write(path, manifest);
    }
}
