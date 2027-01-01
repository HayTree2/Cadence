//! Persistent offline M4A downloads, separate from the session playback cache.
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct DownloadEntry {
    media: String,
    video: String,
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("downloads"))
}

fn valid_media(media: &str) -> bool {
    !media.trim().is_empty() && media.len() <= 512
}

fn nonempty(path: &Path) -> bool {
    fs::metadata(path)
        .map(|metadata| metadata.is_file() && metadata.len() > 0)
        .unwrap_or(false)
}

#[tauri::command]
pub async fn download_track(app: AppHandle, media: String, video: String) -> Result<(), String> {
    if !valid_media(&media) {
        return Err("Invalid download media key".into());
    }
    if !crate::youtube::valid_id(&video) {
        return Err("Invalid video id".into());
    }
    let db = crate::pool(&app).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let gate = crate::youtube::flight(&format!("dl:{video}"));
        let _waiting = gate.lock().map_err(|e| e.to_string())?;
        let dir = directory(&app)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file = dir.join(format!("{video}.m4a"));
        if !nonempty(&file) {
            let cached = crate::youtube::ensure_cached(&app, &video, Instant::now())?;
            let part = dir.join(format!("{video}.part"));
            let _ = fs::remove_file(&part);
            let copied = (|| -> Result<(), String> {
                fs::copy(&cached, &part).map_err(|e| e.to_string())?;
                let expected = fs::metadata(&cached).map_err(|e| e.to_string())?.len();
                let actual = fs::metadata(&part).map_err(|e| e.to_string())?.len();
                if expected == 0 || actual != expected {
                    return Err(format!(
                        "Incomplete offline download: {actual} of {expected} bytes"
                    ));
                }
                Ok(())
            })();
            if let Err(error) = copied {
                let _ = fs::remove_file(&part);
                return Err(error);
            }
            if file.exists() {
                fs::remove_file(&file).map_err(|e| e.to_string())?;
            }
            fs::rename(&part, &file).map_err(|e| e.to_string())?;
        }
        tauri::async_runtime::block_on(
            sqlx::query(
                "INSERT INTO downloads(media,video,added) VALUES(?,?,unixepoch) ON CONFLICT(media) DO UPDATE SET video=excluded.video, added=excluded.added",
            )
            .bind(media)
            .bind(video)
            .execute(&db),
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_download(app: AppHandle, media: String) -> Result<(), String> {
    if !valid_media(&media) {
        return Err("Invalid download media key".into());
    }
    let db = crate::pool(&app).await?;
    let video = sqlx::query_scalar::<_, String>("SELECT video FROM downloads WHERE media=?")
        .bind(&media)
        .fetch_optional(&db)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM downloads WHERE media=?")
        .bind(&media)
        .execute(&db)
        .await
        .map_err(|e| e.to_string())?;
    let Some(video) = video else { return Ok(()) };
    let referenced =
        sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM downloads WHERE video=?)")
            .bind(&video)
            .fetch_one(&db)
            .await
            .map_err(|e| e.to_string())?;
    if !referenced {
        let file = directory(&app)?.join(format!("{video}.m4a"));
        if file.exists() {
            fs::remove_file(file).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn downloads(app: AppHandle) -> Result<Vec<DownloadEntry>, String> {
    let db = crate::pool(&app).await?;
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT media,video FROM downloads ORDER BY added DESC",
    )
    .fetch_all(&db)
    .await
    .map_err(|e| e.to_string())?;
    let dir = directory(&app)?;
    let mut entries = Vec::new();
    for (media, video) in rows {
        let file = dir.join(format!("{video}.m4a"));
        if nonempty(&file) {
            entries.push(DownloadEntry { media, video });
        } else {
            sqlx::query("DELETE FROM downloads WHERE media=?")
                .bind(&media)
                .execute(&db)
                .await
                .map_err(|e| e.to_string())?;
            let _ = fs::remove_file(file);
        }
    }
    Ok(entries)
}

#[tauri::command]
pub async fn download_file(app: AppHandle, media: String) -> Result<Option<String>, String> {
    if !valid_media(&media) {
        return Err("Invalid download media key".into());
    }
    let db = crate::pool(&app).await?;
    let video = sqlx::query_scalar::<_, String>("SELECT video FROM downloads WHERE media=?")
        .bind(&media)
        .fetch_optional(&db)
        .await
        .map_err(|e| e.to_string())?;
    let Some(video) = video else { return Ok(None) };
    let file = directory(&app)?.join(format!("{video}.m4a"));
    if nonempty(&file) {
        return Ok(Some(file.to_string_lossy().into_owned()));
    }
    sqlx::query("DELETE FROM downloads WHERE media=?")
        .bind(&media)
        .execute(&db)
        .await
        .map_err(|e| e.to_string())?;
    let _ = fs::remove_file(file);
    Ok(None)
}
