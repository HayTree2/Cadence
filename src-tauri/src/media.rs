//! Moving backgrounds and song banners: a copy of each chosen file, kept with the library, so it
//! stays when the original is moved. The page may only read this folder.
use std::{fs, path::Path, time::SystemTime};
use tauri::{AppHandle, Manager};

const KINDS: [&str; 9] = [
    "mp4", "m4v", "mov", "webm", "gif", "jpg", "jpeg", "png", "webp",
];

fn keep(folder: &Path, from: &Path) -> Result<String, String> {
    let kind = from
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_lowercase();
    if !KINDS.contains(&kind.as_str()) {
        return Err("Choose a video or a picture.".into());
    }
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(|e| e.to_string())?;
    let to = folder.join(format!("{}.{kind}", stamp.as_nanos()));
    if let Err(e) = fs::copy(from, &to) {
        let _ = fs::remove_file(&to);
        return Err(e.to_string());
    }
    Ok(to.to_string_lossy().into_owned())
}

/// Only ever deletes from its own folder, whatever path it is given.
fn drop(folder: &Path, file: &Path) {
    if let Some(name) = file.file_name() {
        let _ = fs::remove_file(folder.join(name));
    }
}

#[tauri::command]
pub async fn keep_media(app: AppHandle, path: String) -> Result<String, String> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("media");
    tauri::async_runtime::spawn_blocking(move || keep(&folder, Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn drop_media(app: AppHandle, path: String) -> Result<(), String> {
    drop(
        &app.path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("media"),
        Path::new(&path),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_media_and_deletes_only_its_own() {
        let root = std::env::temp_dir().join(format!("cadence-media-{}", std::process::id()));
        let (folder, clip, note) = (
            root.join("media"),
            root.join("clip.MP4"),
            root.join("note.txt"),
        );
        fs::create_dir_all(&root).unwrap();
        fs::write(&clip, "film").unwrap();
        fs::write(&note, "text").unwrap();
        assert!(keep(&folder, &note).is_err());
        let copy = keep(&folder, &clip).unwrap();
        assert!(copy.ends_with(".mp4") && fs::read(&copy).unwrap() == b"film");
        drop(&folder, &clip);
        assert!(clip.exists());
        drop(&folder, Path::new(&copy));
        assert!(!Path::new(&copy).exists() && clip.exists());
        fs::remove_file(clip).unwrap();
        fs::remove_file(note).unwrap();
        fs::remove_dir(folder).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
