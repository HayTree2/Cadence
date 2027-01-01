//! Album, artist and playlist listings for YouTube Search, read with yt-dlp.
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Card {
    id: String,
    title: String,
    subtitle: String,
    image: String,
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn valid(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn list(dir: &Path, target: &str, limit: u32) -> Result<Value, String> {
    let limit = limit.to_string();
    let json = crate::youtube::retrying(
        dir,
        &[
            "--ignore-config",
            "--flat-playlist",
            "-J",
            "--no-warnings",
            "--playlist-end",
            &limit,
        ],
        target,
    )?;
    serde_json::from_slice(&json).map_err(|e| e.to_string())
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}

/// The picture of a playlist is its first video's thumbnail.
fn cover(entries: &Value) -> String {
    match entries[0]["id"].as_str().filter(|id| id.len() == 11) {
        Some(id) => format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
        None => String::new(),
    }
}

fn entries(data: &Value) -> &[Value] {
    data["entries"].as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn card(entry: &Value, image: String) -> Option<Card> {
    Some(Card {
        id: entry["id"].as_str().filter(|id| valid(id))?.into(),
        title: entry["title"].as_str()?.into(),
        subtitle: text(&entry["channel"]),
        image,
    })
}

/// Album search only returns browse ids, so each album is opened to learn its name.
fn albums(dir: &Path, query: &str) -> Result<Vec<Card>, String> {
    let found = list(
        dir,
        &format!(
            "https://music.youtube.com/search?q={}#albums",
            encode(query)
        ),
        8,
    )?;
    let ids: Vec<&str> = entries(&found)
        .iter()
        .filter_map(|e| e["id"].as_str().filter(|id| valid(id)))
        .collect();
    let mut out = Vec::new();
    // Four at a time: quicker than one by one, without a burst of processes.
    for group in ids.chunks(4) {
        std::thread::scope(|scope| {
            let jobs: Vec<_> = group
                .iter()
                .map(|id| {
                    scope.spawn(move || {
                        list(dir, &format!("https://music.youtube.com/browse/{id}"), 1)
                    })
                })
                .collect();
            for job in jobs {
                let Ok(Ok(album)) = job.join() else { continue };
                let Some(id) = album["id"].as_str().filter(|id| valid(id)) else {
                    continue;
                };
                let name = text(&album["title"]);
                out.push(Card {
                    id: id.into(),
                    title: name.strip_prefix("Album - ").unwrap_or(&name).into(),
                    subtitle: text(&album["entries"][0]["channel"]),
                    image: cover(&album["entries"]),
                });
            }
        });
    }
    Ok(out)
}

fn search(dir: &Path, kind: &str, query: &str) -> Result<Vec<Card>, String> {
    let results = |filter: &str| {
        format!(
            "https://www.youtube.com/results?search_query={}&sp={filter}",
            encode(query)
        )
    };
    match kind {
        "albums" => albums(dir, query),
        "playlists" => Ok(entries(&list(dir, &results("EgIQAw%253D%253D"), 20)?)
            .iter()
            .filter_map(|e| {
                let thumbs = e["thumbnails"].as_array();
                card(
                    e,
                    thumbs
                        .and_then(|t| t.last())
                        .map(|t| text(&t["url"]))
                        .unwrap_or_default(),
                )
            })
            .collect()),
        "artists" => {
            let found: Vec<Card> = entries(&list(dir, &results("EgIQAg%253D%253D"), 12)?)
                .iter()
                .filter_map(|e| {
                    let url = e["thumbnails"]
                        .as_array()
                        .and_then(|t| t.last())
                        .map(|t| text(&t["url"]));
                    let url = url.unwrap_or_default();
                    let url = if url.starts_with("//") {
                        format!("https:{url}")
                    } else {
                        url
                    };
                    let mut c = card(e, url)?;
                    c.subtitle.clear();
                    Some(c)
                })
                .collect();
            // The auto-made "- Topic" channels have no songs or releases tab of their own.
            let (topic, real): (Vec<Card>, Vec<Card>) = found
                .into_iter()
                .partition(|c| c.title.ends_with(" - Topic"));
            Ok(if real.is_empty() { topic } else { real })
        }
        "releases" if valid(query) => {
            let url = format!("https://www.youtube.com/channel/{query}/releases");
            match list(dir, &url, 60) {
                Ok(data) => Ok(entries(&data)
                    .iter()
                    .filter_map(|e| card(e, String::new()))
                    .collect()),
                Err(e) if e.contains("does not have a") => Ok(Vec::new()),
                Err(e) => Err(e),
            }
        }
        // One release's picture, fetched after the list is on screen.
        "cover" if valid(query) => {
            let data = list(
                dir,
                &format!("https://www.youtube.com/playlist?list={query}"),
                1,
            )?;
            Ok(vec![Card {
                id: query.into(),
                title: String::new(),
                subtitle: String::new(),
                image: cover(&data["entries"]),
            }])
        }
        "uploads" if valid(query) => {
            let url = format!("https://www.youtube.com/channel/{query}/videos");
            match list(dir, &url, 200) {
                Ok(data) => Ok(entries(&data)
                    .iter()
                    .filter_map(|e| {
                        let mut c = card(e, String::new())?;
                        c.subtitle = (e["duration"].as_f64().unwrap_or(0.) as u64).to_string();
                        Some(c)
                    })
                    .collect()),
                Err(e) if e.contains("does not have a") => Ok(Vec::new()),
                Err(e) => Err(e),
            }
        }
        _ => Err("Unknown search".into()),
    }
}

#[tauri::command]
pub async fn youtube_browse(
    app: AppHandle,
    kind: String,
    query: String,
) -> Result<Vec<Card>, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || search(&dir, &kind, &query))
        .await
        .map_err(|e| e.to_string())?
}
