use lofty::{
    file::{AudioFile, TaggedFileExt},
    picture::PictureType,
    prelude::Accessor,
    probe::Probe,
};
use serde::Serialize;
use sqlx::SqlitePool;
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    path::Path,
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

fn thumbnail(bytes: &[u8], dir: &Path) -> Option<String> {
    if bytes.len() > 16_000_000 {
        return None;
    }
    let mut hash = DefaultHasher::new();
    bytes.hash(&mut hash);
    let file = dir.join(format!("{:x}.jpg", hash.finish()));
    // Lists use the small picture; the song screen uses the "-full" one beside it.
    let large = dir.join(format!("{:x}-full.jpg", hash.finish()));
    if !file.is_file() || !large.is_file() {
        let reader = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .ok()?;
        let (w, h) = reader.into_dimensions().ok()?;
        if w.saturating_mul(h) > 40_000_000 {
            return None;
        }
        let img = image::load_from_memory(bytes).ok()?;
        // Never enlarged: a small cover stays its own size.
        let side = w.max(h).min(960);
        let full = img.thumbnail(side, side).to_rgb8();
        let out = std::io::BufWriter::new(fs::File::create(&large).ok()?);
        image::codecs::jpeg::JpegEncoder::new_with_quality(out, 92)
            .encode_image(&full)
            .ok()?;
        img.thumbnail(180, 180).to_rgb8().save(&file).ok()?;
    }
    Some(file.to_string_lossy().into_owned())
}

// The position on the album: the file's tags first, else a number leading its name ("03 - Song").
fn number(disc: Option<u32>, track: Option<u32>, file: &Path) -> i64 {
    let named = || {
        let name = file.file_stem()?.to_str()?;
        let digits = name.len() - name.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let next = name[digits..].chars().next()?;
        if !(1..=3).contains(&digits) || !(next == ' ' || "-._)".contains(next)) {
            return None;
        }
        name[..digits].parse::<u32>().ok()
    };
    match track.filter(|n| *n > 0).or_else(named) {
        Some(n) => i64::from(disc.unwrap_or(1).max(1)) * 1000 + i64::from(n),
        None => 0,
    }
}

struct Track {
    path: String,
    title: String,
    artist: String,
    album: String,
    number: i64,
    year: i64,
    seconds: i64,
    art: String,
    stamp: String,
}
fn parse(file: &Path, art_dir: &Path, stamp: String) -> Option<Track> {
    let audio = Probe::open(file)
        .ok()?
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    let tag = audio.primary_tag().or_else(|| audio.first_tag());
    let art = tag
        .and_then(|t| {
            t.get_picture_type(PictureType::CoverFront)
                .or_else(|| t.pictures().first())
        })
        .and_then(|p| thumbnail(p.data(), art_dir))
        .unwrap_or_default();
    Some(Track {
        path: file.to_string_lossy().into_owned(),
        stamp,
        art,
        year: tag.and_then(|t| t.year()).map_or(0, i64::from),
        number: number(
            tag.and_then(|t| t.disk()),
            tag.and_then(|t| t.track()),
            file,
        ),
        title: tag
            .and_then(|t| t.title())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| file.file_stem().unwrap_or_default().to_string_lossy())
            .into_owned(),
        artist: tag
            .and_then(|t| t.artist())
            .unwrap_or("Unknown artist".into())
            .into_owned(),
        album: tag
            .and_then(|t| t.album())
            .unwrap_or("Unknown album".into())
            .into_owned(),
        seconds: audio.properties().duration().as_secs_f64().round() as i64,
    })
}

async fn flush(pool: &SqlitePool, rows: &mut Vec<Track>) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    for t in rows.drain(..) {
        sqlx::query("INSERT INTO tracks(source,locator,title,artist,album,duration,art,stamp,number,year) VALUES('local',?,?,?,?,?,?,?,?,?) ON CONFLICT(source,locator) DO UPDATE SET title=excluded.title,artist=excluded.artist,album=excluded.album,duration=excluded.duration,art=excluded.art,stamp=excluded.stamp,number=excluded.number,year=excluded.year")
        .bind(t.path).bind(t.title).bind(t.artist).bind(t.album).bind(t.seconds).bind(t.art).bind(t.stamp).bind(t.number).bind(t.year).execute(&mut *tx).await?;
    }
    tx.commit().await
}
#[derive(Default, Serialize, Clone)]
pub struct Progress {
    found: usize,
    skipped: usize,
    unchanged: usize,
}

fn supported(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "mp3" | "flac" | "ogg" | "wav" | "m4a"
    )
}

#[tauri::command]
pub async fn scan(app: AppHandle, folders: Vec<String>) -> Result<Progress, String> {
    let pool = crate::pool(&app).await?;
    // Android folders live behind content:// URIs; refresh the mirrored copies first so
    // new or changed songs from the picked folders are on disk before walking them.
    #[cfg(target_os = "android")]
    let _ = crate::ytdl::sync_folders().await;
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("art");
    tauri::async_runtime::spawn_blocking(move || -> Result<Progress, String> {
        use tauri::async_runtime::block_on;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut batch = Vec::with_capacity(64);
        let mut stats = Progress::default();
        for root in folders {
            // A single file (added straight to a playlist) is read but not watched as a folder.
            let folder = Path::new(&root).is_dir();
            if !folder && !Path::new(&root).is_file() {
                stats.skipped += 1;
                continue;
            }
            if folder {
                block_on(
                    sqlx::query("INSERT OR IGNORE INTO folders VALUES(?)")
                        .bind(&root)
                        .execute(&pool),
                )
                .map_err(|e| e.to_string())?;
            }
            // Keep a single decoder live. Never build a full path or tag list in memory.
            for entry in WalkDir::new(root).follow_links(false).max_open(12) {
                let Ok(entry) = entry else {
                    stats.skipped += 1;
                    continue;
                };
                let file = entry.path();
                if !entry.file_type().is_file() || !supported(file) {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    stats.skipped += 1;
                    continue;
                };
                let stamp = format!(
                    "{}:{}",
                    meta.len(),
                    meta.modified()
                        .ok()
                        .and_then(|d| d.duration_since(UNIX_EPOCH).ok())
                        .unwrap_or_default()
                        .as_nanos()
                );
                let exists: Option<String> = block_on(
                    sqlx::query_scalar(
                        "SELECT art FROM tracks WHERE source='local' AND locator=? AND stamp=?",
                    )
                    .bind(file.to_string_lossy().into_owned())
                    .bind(&stamp)
                    .fetch_optional(&pool),
                )
                .map_err(|e| e.to_string())?;
                if exists.is_some_and(|art| art.is_empty() || Path::new(&art).exists()) {
                    stats.unchanged += 1;
                    continue;
                }
                if let Some(track) = parse(file, &dir, stamp) {
                    batch.push(track);
                    stats.found += 1;
                } else {
                    stats.skipped += 1;
                }
                if batch.len() >= 64 {
                    block_on(flush(&pool, &mut batch)).map_err(|e| e.to_string())?;
                    let _ = app.emit("scan-progress", &stats);
                }
            }
        }
        if !batch.is_empty() {
            block_on(flush(&pool, &mut batch)).map_err(|e| e.to_string())?;
        }
        Ok(stats)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numbering() {
        let file = |n: &str| number(None, None, Path::new(n));
        assert_eq!(number(Some(2), Some(3), Path::new("a.mp3")), 2003);
        assert_eq!(file("03 - Song.mp3"), 1003);
        assert_eq!(file("7. Song.mp3"), 1007);
        assert_eq!(file("Song 2.mp3"), 0);
        assert_eq!(file("1999.mp3"), 0);
    }
    #[test]
    fn formats() {
        for name in ["a.MP3", "b.flac", "a.wav", "x.Ogg", "a.m4a"] {
            assert!(supported(Path::new(name)))
        }
        assert!(!supported(Path::new("x.mp4")));
    }
    #[test]
    fn cover_cache() {
        let dir = std::env::temp_dir();
        assert_eq!(thumbnail(b"not an image", &dir), None);
        let path = thumbnail(include_bytes!("../icons/icon.png"), &dir).unwrap();
        assert!(image::image_dimensions(&path).unwrap().0 <= 180);
        let large = path.replace(".jpg", "-full.jpg");
        let original = image::load_from_memory(include_bytes!("../icons/icon.png")).unwrap();
        assert_eq!(
            image::image_dimensions(large).unwrap().0,
            original.width().min(960)
        );
    }
}
