//! Keyless YouTube search, playlist listing and stream resolution through yt-dlp.
//! On desktop and Linux the standalone yt-dlp build is downloaded once and run per
//! request; on Android the bundled Python build from youtubedl-android is called
//! through `ytdl.rs`. Nothing here needs a YouTube API key.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
#[cfg(not(target_os = "android"))]
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
#[cfg(not(target_os = "android"))]
use std::{process::Command, sync::atomic::AtomicBool};
use tauri::{AppHandle, Manager};

#[cfg(not(target_os = "android"))]
const RELEASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
#[cfg(not(target_os = "android"))]
static INSTALL: Mutex<()> = Mutex::new(());
#[cfg(not(target_os = "android"))]
static UPDATED: AtomicBool = AtomicBool::new(false);
// Process-local cooldown (unix seconds) after YouTube refuses every client on this connection.
static BOT_UNTIL: AtomicU64 = AtomicU64::new(0);
const BOT_COOLDOWN: u64 = 180;
// Stream URLs are tied to this machine's IP and expire after a few hours. They are
// cached in memory and on disk (valid until their `expire=` timestamp) so replays and
// prefetched tracks never run yt-dlp again. `fresh` bypasses both when a player
// rejects a URL. FLIGHTS serialises concurrent lookups of the same stream.
static STREAMS: OnceLock<Mutex<HashMap<String, Stream>>> = OnceLock::new();
static VIDEOS: OnceLock<Mutex<HashMap<String, Stream>>> = OnceLock::new();
static FLIGHTS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
static DISK: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
pub struct Video {
    id: String,
    title: String,
    artist: String,
    duration: u64,
}
#[derive(Serialize)]
pub struct Found {
    title: Option<String>,
    videos: Vec<Video>,
}

/// A direct media stream resolved with yt-dlp. Audio is played in a plain <audio>
/// element (and video in a muted <video>), so YouTube's player, and with it every
/// ad, is never involved.
#[derive(Serialize, Deserialize, Clone)]
pub struct Stream {
    url: String,
    title: String,
    artist: String,
    duration: u64,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// googlevideo URLs carry their own unix expiry (`&expire=...`). No expiry, no caching.
fn expires_at(url: &str) -> Option<u64> {
    url.split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("")
        .split('&')
        .find_map(|kv| kv.strip_prefix("expire="))
        .and_then(|v| v.parse::<u64>().ok())
}

fn still_valid(stream: &Stream) -> bool {
    expires_at(&stream.url).is_some_and(|e| e > now_secs() + 120)
}

pub(crate) fn flight(key: &str) -> Arc<Mutex<()>> {
    FLIGHTS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .entry(key.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

fn disk_lookup(file: &Path, key: &str) -> Option<Stream> {
    let _guard = DISK.lock().ok()?;
    let map: HashMap<String, Stream> = fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())?;
    map.get(key).cloned()
}

fn disk_store(file: &Path, key: &str, stream: &Stream) {
    let Ok(_guard) = DISK.lock() else { return };
    let mut map: HashMap<String, Stream> = fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    map.retain(|_, s| still_valid(s));
    map.insert(key.to_string(), stream.clone());
    let Ok(json) = serde_json::to_vec(&map) else {
        return;
    };
    let tmp = file.with_extension("json.tmp");
    if fs::write(&tmp, json).is_ok() {
        let _ = fs::rename(&tmp, file);
    }
}

/// One lookup path for audio and video: memory cache -> disk cache -> yt-dlp, with
/// concurrent requests for the same stream sharing a single yt-dlp run.
fn resolve_stream(
    app: &AppHandle,
    kind: &str,
    id: &str,
    args: &[&str],
    mem: &'static OnceLock<Mutex<HashMap<String, Stream>>>,
    fresh: bool,
    started: Instant,
) -> Result<Stream, String> {
    let key = format!("{kind}:{id}");
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let file = dir.join("streams.json");
    let cache = mem.get_or_init(|| Mutex::new(HashMap::new()));
    let hit = |from: &str, s: Stream| {
        eprintln!(
            "[yt] {key} from {from} ({:.0} ms)",
            started.elapsed().as_millis()
        );
        s
    };
    if !fresh {
        if let Some(s) = cache.lock().ok().and_then(|m| m.get(&key).cloned()) {
            if still_valid(&s) {
                return Ok(hit("memory", s));
            }
        }
    }
    let gate = flight(&key);
    let _waiting = gate.lock().map_err(|e| e.to_string())?;
    if !fresh {
        // Whoever held the gate before us may have just resolved this stream.
        if let Some(s) = cache.lock().ok().and_then(|m| m.get(&key).cloned()) {
            if still_valid(&s) {
                return Ok(hit("memory", s));
            }
        }
        if let Some(s) = disk_lookup(&file, &key) {
            if still_valid(&s) {
                cache
                    .lock()
                    .map_err(|e| e.to_string())?
                    .insert(key.clone(), s.clone());
                return Ok(hit("disk", s));
            }
        }
    }
    let stream = resolve(&dir, id, args)?;
    cache
        .lock()
        .map_err(|e| e.to_string())?
        .insert(key.clone(), stream.clone());
    if still_valid(&stream) {
        disk_store(&file, &key, &stream);
    }
    eprintln!(
        "[yt] {key} resolved by yt-dlp ({:.0} ms)",
        started.elapsed().as_millis()
    );
    Ok(stream)
}

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 11
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn last_line(text: &str) -> String {
    text.lines().last().unwrap_or("Command failed").trim().to_string()
}
fn bot_check(error: &str) -> bool {
    let said = error.to_lowercase();
    said.contains("not a bot") || said.contains("captcha")
}
fn gone(error: &str) -> bool {
    ["Private video", "has been removed", "been terminated", "available in your country"]
        .iter()
        .any(|sign| error.contains(sign))
}
fn bot_message(seconds: u64) -> String {
    format!("YouTube bot check: try again in {seconds}s (YouTube is refusing this connection)")
}

struct YoutubeAttempt {
    client: &'static str,
    visitor: String,
}
struct YoutubeAnswer {
    ok: bool,
    output: Vec<u8>,
    error: String,
}

/// Tries visionos, android_vr, tv and yt-dlp's default in order. Bot refusals ask for fresh
/// visitor data on the next client; ordinary failures keep the old single default fallback.
fn try_clients<C, F>(
    call: &C,
    fresh: &mut F,
    now: u64,
    until: &mut u64,
) -> Result<Vec<u8>, String>
where
    C: Fn(&YoutubeAttempt) -> YoutubeAnswer,
    F: FnMut() -> Result<String, String>,
{
    if *until > now {
        return Err(bot_message(*until - now));
    }
    const CLIENTS: [&str; 4] = ["visionos", "android_vr", "tv", ""];
    let mut refused = false;
    for (i, client) in CLIENTS.iter().copied().enumerate() {
        let mut attempt = YoutubeAttempt {
            client,
            visitor: String::new(),
        };
        if refused {
            match fresh() {
                Ok(value) if !value.is_empty() => attempt.visitor = value,
                _ => continue,
            }
        }
        let answer = call(&attempt);
        if answer.ok {
            *until = 0;
            return Ok(answer.output);
        }
        if bot_check(&answer.error) {
            refused = true;
            continue;
        }
        if gone(&answer.error) {
            return Err(last_line(&answer.error));
        }
        if i == 0 {
            let second = call(&YoutubeAttempt {
                client: "",
                visitor: String::new(),
            });
            if second.ok {
                *until = 0;
                return Ok(second.output);
            }
            if bot_check(&second.error) {
                *until = now + BOT_COOLDOWN;
                return Err(bot_message(BOT_COOLDOWN));
            }
            return Err(format!(
                "{} (fallback: {})",
                last_line(&answer.error),
                last_line(&second.error)
            ));
        }
        return Err(last_line(&answer.error));
    }
    *until = now + BOT_COOLDOWN;
    Err(bot_message(BOT_COOLDOWN))
}

/// Only a song that plays ends the wait. One that failed for another reason knows nothing of a
/// wait that began meanwhile, and so leaves it.
fn settle(wait: &AtomicU64, played: bool, now: u64, until: u64) {
    if played {
        wait.store(0, Ordering::Relaxed);
    } else if until > now {
        wait.fetch_max(until, Ordering::Relaxed);
    }
}

/// Fetches a fresh visitor id from YouTube's own visitor endpoint.
fn fresh_visitor() -> Result<String, String> {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut response = ureq::post("https://www.youtube.com/youtubei/v1/visitor_id")
        .config()
        .timeout_global(Some(Duration::from_secs(8)))
        .http_status_as_error(false)
        .build()
        .header("Content-Type", "application/json")
        .header("Origin", "https://www.youtube.com")
        .header("Referer", "https://www.youtube.com/")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        )
        .send(r#"{"context":{"client":{"clientName":"WEB","clientVersion":"2.20260701.00.00","hl":"en","gl":"US"}}}"#)
        .map_err(|e| e.to_string())?;
    if response.status().as_u16() != 200 {
        return Err("YouTube visitor request failed".into());
    }
    let text = response
        .body_mut()
        .read_to_string()
        .map_err(|e| e.to_string())?;
    let data: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    data["responseContext"]["visitorData"]
        .as_str()
        .filter(|value| !value.is_empty())
        .map(String::from)
        .ok_or_else(|| "YouTube visitor request failed".into())
}

#[cfg(not(target_os = "android"))]
fn command(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // no console window
    c
}

#[cfg(not(target_os = "android"))]
fn output(c: &mut Command) -> Result<Vec<u8>, String> {
    let out = c.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(out.stdout);
    }
    let text = String::from_utf8_lossy(&out.stderr);
    Err(text.lines().last().unwrap_or("Command failed").to_string())
}

/// The standalone yt-dlp build for this platform, as named in its release assets.
#[cfg(not(target_os = "android"))]
fn asset() -> &'static str {
    if cfg!(windows) {
        "yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "yt-dlp_macos"
    } else if cfg!(all(target_arch = "aarch64", unix)) {
        "yt-dlp_linux_aarch64"
    } else if cfg!(all(target_arch = "arm", unix)) {
        "yt-dlp_linux_armv7l"
    } else {
        "yt-dlp_linux"
    }
}

/// Local file name for the yt-dlp binary.
#[cfg(not(target_os = "android"))]
fn binary(dir: &Path) -> PathBuf {
    dir.join(if cfg!(windows) {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    })
}

/// Downloads yt-dlp once, and keeps it only if it matches the release checksum.
#[cfg(not(target_os = "android"))]
fn install(dir: &Path) -> Result<PathBuf, String> {
    let _guard = INSTALL.lock().map_err(|e| e.to_string())?;
    let exe = binary(dir);
    if exe.exists() {
        return Ok(exe);
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let curl = {
        let root = std::env::var_os("SystemRoot").ok_or("Windows folder not found")?;
        PathBuf::from(root).join("System32").join("curl.exe")
    };
    #[cfg(not(windows))]
    let curl = PathBuf::from("curl"); // ships with practically every desktop Linux
    let fetch = |name: &str| {
        let mut c = command(&curl);
        c.args(["-sSfL", "--connect-timeout", "20", "--max-time", "300"])
            .arg(format!("{RELEASE}{name}"));
        c
    };
    let name = asset();
    let sums = String::from_utf8(output(&mut fetch("SHA2-256SUMS"))?).map_err(|e| e.to_string())?;
    let expected = sums
        .lines()
        .find_map(|l| {
            let (hash, file) = l.split_once(' ')?;
            (file.trim_start_matches([' ', '*']) == name).then(|| hash.to_string())
        })
        .ok_or("yt-dlp checksum missing")?;
    let part = dir.join("yt-dlp.part");
    output(fetch(name).arg("-o").arg(&part))?;
    let bytes = std::fs::read(&part).map_err(|e| e.to_string())?;
    let actual: String = Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if actual != expected {
        let _ = std::fs::remove_file(&part);
        return Err("Downloaded yt-dlp failed its checksum".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&part, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    std::fs::rename(&part, &exe).map_err(|e| e.to_string())?;
    Ok(exe)
}

fn parse(json: &[u8]) -> Result<Found, String> {
    let data: Value = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    let videos = data["entries"]
        .as_array()
        .ok_or("yt-dlp returned no results")?
        .iter()
        .filter_map(|v| {
            let id = v["id"].as_str().filter(|id| id.len() == 11)?;
            let title = v["title"].as_str()?;
            if title == "[Private video]" || title == "[Deleted video]" {
                return None;
            }
            Some(Video {
                id: id.into(),
                title: title.into(),
                artist: v["channel"]
                    .as_str()
                    .or(v["uploader"].as_str())
                    .unwrap_or("YouTube")
                    .into(),
                duration: v["duration"].as_f64().unwrap_or(0.) as u64,
            })
        })
        .collect();
    Ok(Found {
        title: data["title"].as_str().map(String::from),
        videos,
    })
}

#[cfg(not(target_os = "android"))]
fn attempt(exe: &Path, args: &[&str], target: &str) -> Result<Vec<u8>, String> {
    let mut c = command(exe);
    c.args(args)
        .args(["--socket-timeout", "20", "--encoding", "utf-8", "--"])
        .arg(target);
    let out = c.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(out.stdout);
    }
    let text = String::from_utf8_lossy(&out.stderr).into_owned();
    Err(if text.trim().is_empty() {
        "Command failed".into()
    } else {
        text
    })
}

fn cookies_file(dir: &Path) -> PathBuf {
    dir.join("youtube-cookies.txt")
}
fn auth_cookies(jar: &str) -> bool {
    let login = jar.contains("\tLOGIN_INFO\t");
    let sapisid = jar.contains("\tSAPISID\t") || jar.contains("\t__Secure-3PAPISID\t") || jar.contains("\tSAPISID1P\t");
    login && sapisid
}

/// Runs yt-dlp with its full stderr kept so bot-check errors can be classified.
#[cfg(not(target_os = "android"))]
fn retrying_raw(dir: &Path, args: &[&str], target: &str) -> Result<Vec<u8>, String> {
    let exe = install(dir)?;
    let mut owned: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let file = cookies_file(dir);
    if file.exists() {
        owned.push("--cookies".into());
        owned.push(file.to_string_lossy().into_owned());
    }
    let full: Vec<&str> = owned.iter().map(String::as_str).collect();
    match attempt(&exe, &full, target) {
        Ok(out) => Ok(out),
        Err(error) => {
            if bot_check(&error) || gone(&error) {
                return Err(error);
            }
            // YouTube changes break old releases, so update once per session and retry.
            if UPDATED.swap(true, Ordering::Relaxed) {
                return Err(error);
            }
            output(command(&exe).args(["--ignore-config", "-U"])).map_err(|_| error.clone())?;
            attempt(&exe, &full, target)
        }
    }
}

/// Android runs the Python build bundled in the APK, so there is no binary to install.
#[cfg(target_os = "android")]
fn retrying_raw(dir: &Path, args: &[&str], target: &str) -> Result<Vec<u8>, String> {
    let mut owned: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let file = cookies_file(dir);
    if file.exists() {
        owned.push("--cookies".into());
        owned.push(file.to_string_lossy().into_owned());
    }
    owned.extend([
        "--socket-timeout".into(),
        "20".into(),
        "--encoding".into(),
        "utf-8".into(),
        "--".into(),
        target.to_string(),
    ]);
    let full: Vec<&str> = owned.iter().map(String::as_str).collect();
    crate::ytdl::run(&full)
}

#[cfg(not(target_os = "android"))]
pub(crate) fn retrying(dir: &Path, args: &[&str], target: &str) -> Result<Vec<u8>, String> {
    retrying_raw(dir, args, target).map_err(|error| last_line(&error))
}

/// Android's bundled downloader, with errors reduced to their last line as before.
#[cfg(target_os = "android")]
pub(crate) fn retrying(dir: &Path, args: &[&str], target: &str) -> Result<Vec<u8>, String> {
    retrying_raw(dir, args, target).map_err(|error| last_line(&error))
}

fn run(dir: &Path, target: &str) -> Result<Found, String> {
    let json = retrying(
        dir,
        &["--ignore-config", "--flat-playlist", "-J", "--no-warnings"],
        target,
    )?;
    parse(&json)
}

// Prefer AAC/M4A audio: it decodes everywhere (including WebKitGTK), and some
// googlevideo edge nodes reject Chrome's open-ended range request for WebM/Opus
// while serving M4A normally, which WebView reports as an "unsupported source".
const AUDIO: &[&str] = &[
    "--ignore-config",
    "-f",
    "bestaudio[ext=m4a][protocol=https]/bestaudio[ext=m4a]/bestaudio[protocol=https]/bestaudio/best",
    "-g",
    "--print",
    "%(duration)s",
    "--print",
    "%(title)s",
    "--print",
    "%(channel,uploader)s",
    "--no-warnings",
];

/// The highest bitrate the listener asked for, in kbps.
static QUALITY: AtomicU32 = AtomicU32::new(364);

#[tauri::command]
pub fn audio_quality(limit: u32) {
    QUALITY.store(limit.clamp(64, 364), Ordering::Relaxed);
}

/// The cache name for the wanted quality, and what to put before AUDIO's own choice. YouTube has
/// AAC at about 48 and 129 kbps, and 256 for some videos, so there are three real steps.
fn tier(limit: u32) -> (&'static str, &'static str) {
    match limit {
        0..=127 => ("a48", "worstaudio[ext=m4a][protocol=https]/"),
        128..=255 => ("a128", "bestaudio[ext=m4a][protocol=https][abr<=135]/"),
        _ => ("a", ""),
    }
}

fn resolve_audio(
    app: &AppHandle,
    id: &str,
    fresh: bool,
    started: Instant,
) -> Result<Stream, String> {
    let (kind, first) = tier(QUALITY.load(Ordering::Relaxed));
    let format = format!("{first}{}", AUDIO[2]);
    let mut args = AUDIO.to_vec();
    args[2] = &format;
    resolve_stream(app, kind, id, &args, &STREAMS, fresh, started)
}

// Video-only MP4 stream for the synced-muted-video view (Linux, Android). A muxed
// progressive format is no longer offered for most videos; the audio companion
// stream is already resolved separately, so only the picture is needed here.
const VIDEO: &[&str] = &[
    "--ignore-config",
    "-f",
    "bv*[ext=mp4][protocol=https]/bv*[protocol=https]/bv*",
    "-g",
    "--print",
    "%(duration)s",
    "--print",
    "%(title)s",
    "--print",
    "%(channel,uploader)s",
    "--no-warnings",
];

/// yt-dlp prints the requested fields first (duration, title, artist) and the
/// stream URL last, one per line.
fn parse_stream(raw: &[u8]) -> Result<Stream, String> {
    let text = String::from_utf8_lossy(raw);
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let at = lines
        .iter()
        .position(|l| l.starts_with("https://") || l.starts_with("http://"))
        .ok_or("yt-dlp returned no media stream")?;
    let fields = &lines[..at];
    let field = |s: &str| {
        if s == "NA" {
            String::new()
        } else {
            s.to_string()
        }
    };
    let duration = fields
        .first()
        .and_then(|d| d.parse::<f64>().ok())
        .unwrap_or(0.)
        .round() as u64;
    let (title, artist) = match fields.len() {
        0 | 1 => (String::new(), String::new()),
        2 => (field(fields[1]), String::new()),
        n => (fields[1..n - 1].join(" "), field(fields[n - 1])),
    };
    Ok(Stream {
        url: lines[at].to_string(),
        title,
        artist,
        duration,
    })
}

// yt-dlp's default client order is slow on a phone: it tries tv_samsung first (which
// only offers HLS, filtered out below), then visionos, taking ~15 s per song on the
// Android emulator. Asking for visionos up front resolves in ~4 s; the default order
// stays as a fallback in `resolve` in case the client name ever stops working.
fn resolve(dir: &Path, id: &str, args: &[&str]) -> Result<Stream, String> {
    let target = format!("https://www.youtube.com/watch?v={id}");
    let call = |attempt: &YoutubeAttempt| -> YoutubeAnswer {
        let mut extractor = String::from("youtube:");
        if !attempt.client.is_empty() {
            extractor.push_str("player_client=");
            extractor.push_str(attempt.client);
        }
        if !attempt.visitor.is_empty() {
            if !extractor.ends_with(':') {
                extractor.push(';');
            }
            extractor.push_str("visitor_data=");
            extractor.push_str(&attempt.visitor);
        }
        let mut full: Vec<&str> = Vec::new();
        if !attempt.client.is_empty() || !attempt.visitor.is_empty() {
            full.push("--extractor-args");
            full.push(&extractor);
        }
        full.extend_from_slice(args);
        match retrying_raw(dir, &full, &target) {
            Ok(output) => YoutubeAnswer {
                ok: true,
                output,
                error: String::new(),
            },
            Err(error) => YoutubeAnswer {
                ok: false,
                output: Vec::new(),
                error,
            },
        }
    };
    let now = now_secs();
    let mut until = BOT_UNTIL.load(Ordering::Relaxed);
    let mut fresh = || fresh_visitor();
    let result = try_clients(&call, &mut fresh, now, &mut until);
    settle(&BOT_UNTIL, result.is_ok(), now, until);
    parse_stream(&result?)
}

#[tauri::command]
pub async fn youtube(app: AppHandle, query: String, playlist: bool) -> Result<Found, String> {
    let target = if playlist {
        if !query
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err("Invalid playlist link".into());
        }
        format!("https://www.youtube.com/playlist?list={query}")
    } else {
        format!("ytsearch25:{query}")
    };
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || run(&dir, &target))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn youtube_audio(
    app: AppHandle,
    id: String,
    fresh: Option<bool>,
) -> Result<Stream, String> {
    if !valid_id(&id) {
        return Err("Invalid video id".into());
    }
    let fresh = fresh.unwrap_or(false);
    let started = Instant::now();
    tauri::async_runtime::spawn_blocking(move || resolve_audio(&app, &id, fresh, started))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn youtube_video(
    app: AppHandle,
    id: String,
    fresh: Option<bool>,
) -> Result<Stream, String> {
    if !valid_id(&id) {
        return Err("Invalid video id".into());
    }
    let fresh = fresh.unwrap_or(false);
    let started = Instant::now();
    tauri::async_runtime::spawn_blocking(move || {
        resolve_stream(&app, "v", &id, VIDEO, &VIDEOS, fresh, started)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn youtube_cookie_status(app: AppHandle) -> bool {
    let Ok(dir) = app.path().app_local_data_dir() else {
        return false;
    };
    fs::read_to_string(cookies_file(&dir))
        .map(|jar| auth_cookies(&jar))
        .unwrap_or(false)
}

#[tauri::command]
pub fn youtube_cookie_header(app: AppHandle) -> Result<Value, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let jar = fs::read_to_string(cookies_file(&dir))
        .map_err(|_| "Sign in to YouTube Music first.".to_string())?;
    if !auth_cookies(&jar) {
        return Err("Sign in to YouTube Music first.".into());
    }
    let mut cookie = String::new();
    let mut sapisid = String::new();
    for line in jar.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 7 || !parts[0].contains("youtube.com") {
            continue;
        }
        let (name, value) = (parts[5], parts[6]);
        if name == "SAPISID"
            || (sapisid.is_empty() && (name == "__Secure-3PAPISID" || name == "SAPISID1P"))
        {
            sapisid = value.to_string();
        }
        if !cookie.is_empty() {
            cookie.push_str("; ");
        }
        cookie.push_str(name);
        cookie.push('=');
        cookie.push_str(value);
    }
    if cookie.is_empty() || sapisid.is_empty() {
        return Err("Your YouTube sign-in has expired. Sign in again.".into());
    }
    Ok(json!({ "cookie": cookie, "sapisid": sapisid }))
}

#[tauri::command]
pub fn youtube_forget_cookies(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let _ = fs::remove_file(cookies_file(&dir));
    Ok(())
}

// ---- session audio cache ---------------------------------------------------------
// Downloaded audio lives in <cache>/audio/<id>.m4a for one run of the app: it is
// wiped at startup, on a graceful exit and whenever the frontend reloads, and capped
// so a long session can't fill storage. `streams.json` (the resolved URLs) outlives
// it, so a relaunch only re-downloads the bytes, it doesn't re-run yt-dlp.

const AUDIO_CACHE_MAX: usize = 40;

/// Removes every cached audio file (called at process start, on exit and on reload).
pub fn clear_audio_cache(app: &AppHandle) {
    if let Ok(dir) = app.path().app_cache_dir() {
        let _ = fs::remove_dir_all(dir.join("audio"));
    }
}

/// The frontend calls this on load: a WebView reload keeps the Rust process alive on
/// desktop, so the startup wipe alone wouldn't free the session cache in that case.
#[tauri::command]
pub async fn reset_audio_cache(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clear_audio_cache(&app))
        .await
        .map_err(|e| e.to_string())
}

fn audio_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("audio");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Content length from the stream URL's `clen=` parameter.
fn content_length(url: &str) -> Option<u64> {
    url.split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("")
        .split('&')
        .find_map(|kv| kv.strip_prefix("clen="))
        .and_then(|v| v.parse().ok())
}

/// Some googlevideo edge nodes reject Chrome's open-ended `Range: bytes=0-` with 403
/// (WebView reports that as a format error) but always serve a bounded range, so the
/// download asks for the exact byte range `0..clen-1`.
fn download_audio(url: &str, target: &Path) -> Result<(), String> {
    static TLS: std::sync::Once = std::sync::Once::new();
    TLS.call_once(|| {
        #[allow(deprecated)] // ring is chosen over aws-lc for clean Android cross-compiles
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    let total = content_length(url).ok_or("Stream URL has no length")?;
    let range = format!("bytes=0-{}", total.saturating_sub(1));
    let res = ureq::get(url)
        .config()
        .timeout_global(Some(Duration::from_secs(90)))
        .build()
        .header("Range", &range)
        .header("Accept-Encoding", "identity")
        .call()
        .map_err(|e| e.to_string())?;
    let mut body = res.into_body();
    let mut out = fs::File::create(target).map_err(|e| e.to_string())?;
    std::io::copy(&mut body.as_reader(), &mut out).map_err(|e| e.to_string())?;
    let done = out.metadata().map_err(|e| e.to_string())?.len();
    if done != total {
        return Err(format!("Short download: {done} of {total} bytes"));
    }
    Ok(())
}

/// Evicts the least recently used files beyond AUDIO_CACHE_MAX, never `keep`.
fn prune_audio(dir: &Path, keep: &str) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "m4a"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if files.len() <= AUDIO_CACHE_MAX {
        return;
    }
    files.sort_by_key(|(t, _)| *t);
    let extra = files.len() - AUDIO_CACHE_MAX;
    for (_, path) in files.into_iter().take(extra) {
        if path.file_stem().and_then(|s| s.to_str()) != Some(keep) {
            let _ = fs::remove_file(path);
        }
    }
}

/// Downloads the song into the session cache unless it is already there, returning
/// the cached file's path. One download per song at a time: a prefetch and an
/// impatient Play tap for the same track must not write the same temp file.
pub(crate) fn ensure_cached(
    app: &AppHandle,
    id: &str,
    started: Instant,
) -> Result<PathBuf, String> {
    let gate = flight(&format!("f:{id}"));
    let _waiting = gate.lock().map_err(|e| e.to_string())?;
    let dir = audio_cache_dir(app)?;
    // Each quality keeps its own copy, so a change is heard from the next song on.
    let name = format!("{id}-{}", tier(QUALITY.load(Ordering::Relaxed)).0);
    let file = dir.join(format!("{name}.m4a"));
    if fs::metadata(&file).map(|m| m.len()).unwrap_or(0) == 0 {
        let part = dir.join(format!("{name}.part"));
        let download = |fresh: bool| -> Result<(), String> {
            let stream = resolve_audio(app, id, fresh, Instant::now())?;
            download_audio(&stream.url, &part)
        };
        if let Err(first) = download(false) {
            // The cached URL may have expired or been rejected by its edge node.
            let _ = fs::remove_file(&part);
            download(true).map_err(|e| format!("{first}; fresh: {e}"))?;
        }
        if file.exists() {
            let _ = fs::remove_file(&file);
        }
        fs::rename(&part, &file).map_err(|e| e.to_string())?;
        prune_audio(&dir, &name);
        eprintln!(
            "[yt] a:{id} downloaded to session cache ({:.0} ms)",
            started.elapsed().as_millis()
        );
    }
    // Mark as recently used so eviction removes the oldest songs first.
    if let Ok(f) = fs::File::options().write(true).open(&file) {
        let _ = f.set_modified(SystemTime::now());
    }
    Ok(file)
}

/// Path of the song's copy in the session audio cache (downloaded on first use), for
/// the native player to read directly.
#[tauri::command]
pub async fn youtube_cached_file(app: AppHandle, id: String) -> Result<String, String> {
    if !valid_id(&id) {
        return Err("Invalid video id".into());
    }
    let started = Instant::now();
    let path = tauri::async_runtime::spawn_blocking(move || ensure_cached(&app, &id, started))
        .await
        .map_err(|e| e.to_string())??;
    Ok(path.to_string_lossy().into_owned())
}

/// Same cache, but hands the bytes to the frontend for the WebView blob fallback.
/// Calling this also warms the file used by the native player.
#[tauri::command]
pub async fn youtube_cached_audio(
    app: AppHandle,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    if !valid_id(&id) {
        return Err("Invalid video id".into());
    }
    let started = Instant::now();
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let file = ensure_cached(&app, &id, started)?;
        fs::read(&file).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    fn answer(ok: bool, output: &str, error: &str) -> YoutubeAnswer {
        YoutubeAnswer {
            ok,
            output: output.as_bytes().to_vec(),
            error: error.into(),
        }
    }

    #[test]
    fn bot_errors_are_classified() {
        assert!(bot_check("ERROR: Sign in to confirm you're not a bot"));
        assert!(bot_check("Sign in to confirm you\u{2019}re not a bot"));
        assert!(bot_check("ERROR: CAPTCHA required"));
        assert!(!bot_check("ERROR: Video unavailable"));
        assert!(!bot_check("ERROR: Requested format is not available"));
    }

    #[test]
    fn success_stops_after_the_first_client() {
        let seen = RefCell::new(Vec::new());
        let call = |attempt: &YoutubeAttempt| {
            seen.borrow_mut()
                .push((attempt.client, attempt.visitor.clone()));
            answer(true, "sound", "")
        };
        let fresh_calls = Cell::new(0);
        let mut fresh = || {
            fresh_calls.set(fresh_calls.get() + 1);
            Ok("visitor".to_string())
        };
        let mut until = 0;
        assert_eq!(
            try_clients(&call, &mut fresh, 1000, &mut until).unwrap(),
            b"sound"
        );
        assert_eq!(*seen.borrow(), vec![("visionos", String::new())]);
        assert_eq!(fresh_calls.get(), 0);
        assert_eq!(until, 0);
    }

    #[test]
    fn bot_refusals_rotate_clients_and_refresh_visitor() {
        let seen = RefCell::new(Vec::new());
        let call = |attempt: &YoutubeAttempt| {
            seen.borrow_mut()
                .push((attempt.client, attempt.visitor.clone()));
            if attempt.client == "visionos" || attempt.client == "android_vr" {
                answer(false, "", "Sign in to confirm you're not a bot")
            } else {
                answer(true, "sound", "")
            }
        };
        let fresh_calls = Cell::new(0);
        let mut fresh = || {
            fresh_calls.set(fresh_calls.get() + 1);
            Ok(format!("visitor-{}", fresh_calls.get()))
        };
        let mut until = 0;
        assert_eq!(
            try_clients(&call, &mut fresh, 1000, &mut until).unwrap(),
            b"sound"
        );
        assert_eq!(
            *seen.borrow(),
            vec![
                ("visionos", String::new()),
                ("android_vr", "visitor-1".into()),
                ("tv", "visitor-2".into())
            ]
        );
        assert_eq!(fresh_calls.get(), 2);
        assert_eq!(until, 0);
    }

    #[test]
    fn full_refusal_starts_and_uses_the_cooldown() {
        let seen = RefCell::new(Vec::new());
        let call = |attempt: &YoutubeAttempt| {
            seen.borrow_mut()
                .push((attempt.client, attempt.visitor.clone()));
            answer(false, "", "Sign in to confirm you\u{2019}re not a bot")
        };
        let fresh_calls = Cell::new(0);
        let mut fresh = || {
            fresh_calls.set(fresh_calls.get() + 1);
            Ok(format!("visitor-{}", fresh_calls.get()))
        };
        let mut until = 0;
        let error = try_clients(&call, &mut fresh, 1000, &mut until).unwrap_err();
        assert!(error.contains("YouTube bot check: try again in 180s"));
        assert_eq!(until, 1180);
        assert_eq!(fresh_calls.get(), 3);
        assert_eq!(
            seen.borrow().iter().map(|entry| entry.0).collect::<Vec<_>>(),
            vec!["visionos", "android_vr", "tv", ""]
        );

        let cold_calls = Cell::new(0);
        let never = |_: &YoutubeAttempt| {
            cold_calls.set(cold_calls.get() + 1);
            answer(true, "sound", "")
        };
        let later_fresh = Cell::new(0);
        let mut no_fresh = || {
            later_fresh.set(later_fresh.get() + 1);
            Ok("never".to_string())
        };
        let error = try_clients(&never, &mut no_fresh, 1050, &mut until).unwrap_err();
        assert!(error.contains("YouTube bot check: try again in 130s"));
        assert_eq!(cold_calls.get(), 0);
        assert_eq!(later_fresh.get(), 0);
        assert_eq!(until, 1180);
    }

    #[test]
    fn another_failure_keeps_the_cooldown() {
        let wait = AtomicU64::new(0);
        settle(&wait, false, 1000, 1180);
        settle(&wait, false, 1001, 0);
        settle(&wait, false, 1001, 1100);
        assert_eq!(wait.load(Ordering::Relaxed), 1180);
        settle(&wait, true, 1001, 0);
        assert_eq!(wait.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn ordinary_failure_falls_back_to_default_once() {
        let seen = RefCell::new(Vec::new());
        let call = |attempt: &YoutubeAttempt| {
            seen.borrow_mut()
                .push((attempt.client, attempt.visitor.clone()));
            if attempt.client == "visionos" {
                answer(false, "", "ERROR: network unreachable")
            } else {
                answer(true, "sound", "")
            }
        };
        let fresh_calls = Cell::new(0);
        let mut fresh = || {
            fresh_calls.set(fresh_calls.get() + 1);
            Ok("visitor".to_string())
        };
        let mut until = 0;
        assert_eq!(
            try_clients(&call, &mut fresh, 1000, &mut until).unwrap(),
            b"sound"
        );
        assert_eq!(
            *seen.borrow(),
            vec![("visionos", String::new()), ("", String::new())]
        );
        assert_eq!(fresh_calls.get(), 0);
        assert_eq!(until, 0);
    }
}
