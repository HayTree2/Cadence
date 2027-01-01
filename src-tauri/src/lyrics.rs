//! Lyrics for the song screen: the song's own `.lrc` file or tag first, then LRCLIB, a free
//! database that needs no key. Only the title, artist, album and length are sent to it.
use lofty::{file::TaggedFileExt, tag::ItemKey};
use serde_json::Value;
use std::{path::Path, time::Duration};

const API: &str = "https://lrclib.net/api";

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Lyrics {
    /// Plain text, or LRC lines with [mm:ss.xx] times.
    text: String,
    online: bool,
    /// The LRCLIB entry the words came from, for a link to its page.
    id: Option<u64>,
}

fn from_file(path: &Path) -> Option<String> {
    let beside = std::fs::read_to_string(path.with_extension("lrc")).ok();
    let tagged = || {
        let file = lofty::read_from_path(path).ok()?;
        file.tags()
            .iter()
            .find_map(|t| t.get_string(&ItemKey::Lyrics).map(str::to_owned))
    };
    beside.or_else(tagged).filter(|t| !t.trim().is_empty())
}

fn get(path: &str, query: &[(&str, &str)]) -> Result<Option<Value>, String> {
    #[allow(deprecated)] // ring, as for audio downloads
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut request = ureq::get(format!("{API}/{path}"))
        .config()
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .build()
        .header("User-Agent", "Cadence");
    for (key, value) in query {
        request = request.query(key, value);
    }
    let mut response = request.call().map_err(|e| e.to_string())?;
    match response.status().as_u16() {
        200 => {
            let text = response
                .body_mut()
                .read_to_string()
                .map_err(|e| e.to_string())?;
            serde_json::from_str(&text)
                .map(Some)
                .map_err(|e| e.to_string())
        }
        404 => Ok(None),
        other => Err(format!("LRCLIB answered {other}")),
    }
}

fn words(entry: &Value, field: &str) -> Option<String> {
    entry[field]
        .as_str()
        .filter(|t| !t.trim().is_empty())
        .map(str::to_owned)
}

/// Words typed to get past a filter, such as "b!tch": a sign of a poor entry.
fn censored(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let masked = chars
        .windows(3)
        .filter(|w| w[0].is_alphabetic() && matches!(w[1], '!' | '*') && w[2].is_alphabetic())
        .count();
    masked + text.to_lowercase().matches("fvck").count() > 2
}

/// Seconds at which the last timed line comes.
fn ends(text: &str) -> f64 {
    text.lines()
        .rev()
        .find_map(|line| {
            let (minutes, seconds) = line.strip_prefix('[')?.split_once(']')?.0.split_once(':')?;
            Some(minutes.parse::<f64>().ok()? * 60.0 + seconds.parse::<f64>().ok()?)
        })
        .unwrap_or(0.0)
}

/// Timed words are used only when their song is about as long as this one; otherwise they drift.
/// Anyone can add to the database, so of those we avoid censored entries and take the one whose
/// timing most others agree with.
fn pick(entries: &[Value], length: f64) -> Option<String> {
    let close =
        |e: &&Value| length <= 0.0 || (e["duration"].as_f64().unwrap_or(0.0) - length).abs() <= 7.0;
    let timed: Vec<String> = entries
        .iter()
        .filter(close)
        .filter_map(|e| words(e, "syncedLyrics"))
        .collect();
    let mut all: Vec<f64> = timed.iter().map(|t| ends(t)).collect();
    all.sort_by(f64::total_cmp);
    let usual = all.get(all.len() / 2).copied().unwrap_or(0.0);
    timed
        .into_iter()
        .min_by_key(|t| (censored(t), (ends(t) - usual).abs() as u64))
        .or_else(|| entries.iter().find_map(|e| words(e, "plainLyrics")))
}

fn from_web(artist: &str, track: &str, album: &str, length: f64) -> Result<Option<Lyrics>, String> {
    let found = get("search", &[("artist_name", artist), ("track_name", track)])?;
    let mut all = found
        .as_ref()
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    // The exact match joins the comparison; alone it is not always the best one.
    if !album.is_empty() && length > 0.0 {
        let seconds = format!("{}", length.round());
        let exact = [
            ("artist_name", artist),
            ("track_name", track),
            ("album_name", album),
            ("duration", &seconds),
        ];
        all.extend(get("get", &exact)?);
    }
    Ok(pick(&all, length).map(|text| {
        let id = all
            .iter()
            .find(|e| {
                ["syncedLyrics", "plainLyrics"]
                    .iter()
                    .any(|f| e[*f].as_str() == Some(text.as_str()))
            })
            .and_then(|e| e["id"].as_u64());
        Lyrics {
            text,
            online: true,
            id,
        }
    }))
}

#[tauri::command]
pub async fn lyrics(
    path: Option<String>,
    artist: String,
    track: String,
    album: String,
    duration: f64,
    online: bool,
) -> Result<Option<Lyrics>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(text) = path.as_deref().and_then(|p| from_file(Path::new(p))) {
            return Ok(Some(Lyrics {
                text,
                online: false,
                id: None,
            }));
        }
        if !online || artist.is_empty() || track.is_empty() {
            return Ok(None);
        }
        from_web(&artist, &track, &album, duration)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn timed_words_need_a_matching_length() {
        let all = [
            json!({"duration": 300, "syncedLyrics": "[00:01.00]long", "plainLyrics": "long"}),
            json!({"duration": 181, "syncedLyrics": "[00:01.00]right", "plainLyrics": "right"}),
        ];
        assert_eq!(pick(&all, 180.0).as_deref(), Some("[00:01.00]right"));
        assert_eq!(pick(&all, 100.0).as_deref(), Some("long"));
    }

    #[test]
    fn censored_and_odd_entries_lose() {
        let good = "[00:01.00]one\n[03:00.00]two";
        let all = [
            json!({"duration": 180, "syncedLyrics": "[00:01.00]b!tch sh!t a*s\n[03:00.00]two"}),
            json!({"duration": 180, "syncedLyrics": "[00:01.00]early\n[02:30.00]two"}),
            json!({"duration": 180, "syncedLyrics": good}),
            json!({"duration": 180, "syncedLyrics": good}),
        ];
        assert_eq!(pick(&all, 180.0).as_deref(), Some(good));
    }

    #[test]
    fn an_lrc_file_beside_the_song_is_used() {
        let song = std::env::temp_dir().join("cadence-lyrics-test.mp3");
        std::fs::write(song.with_extension("lrc"), "[00:02.00]hello").unwrap();
        assert_eq!(from_file(&song).as_deref(), Some("[00:02.00]hello"));
        std::fs::remove_file(song.with_extension("lrc")).unwrap();
    }
}
