fn main() {
    // The Android sources live in the repo so they survive regenerating gen/android.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        let dst = std::path::Path::new("gen/android/app/src/main/java/app/cadence/desktop");
        for name in ["YtdlPlugin.kt", "MainActivity.kt"] {
            let src = std::path::Path::new("android").join(name);
            println!("cargo:rerun-if-changed=android/{name}");
            if src.exists() {
                let _ = std::fs::create_dir_all(dst);
                let _ = std::fs::copy(src, dst.join(name));
            }
        }
    }
    tauri_build::build();
}
