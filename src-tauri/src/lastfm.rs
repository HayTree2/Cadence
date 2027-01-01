//! Last.fm scrobbling. The app's key and secret are compiled in from `lastfm.keys`, which is never
//! committed; a build without that file simply has no Last.fm option.
use serde::Deserialize;
use std::{collections::BTreeMap, time::Duration};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

const KEY: Option<&str> = option_env!("LASTFM_KEY");
const SECRET: Option<&str> = option_env!("LASTFM_SECRET");
const API: &str = "https://ws.audioscrobbler.com/2.0/";

#[derive(Deserialize)]
pub struct Play {
    artist: String,
    track: String,
    album: String,
    duration: u64,
    timestamp: u64,
}

/// Every call is signed: the parameters in name order, then the secret.
fn signature(params: &BTreeMap<String, String>, secret: &str) -> String {
    let text: String = params.iter().map(|(k, v)| format!("{k}{v}")).collect();
    format!("{:x}", md5::compute(text + secret))
}

/// Errors are "session" (sign in again), "retry" (keep for later) or Last.fm's own message.
fn call(method: &str, mut params: BTreeMap<String, String>) -> Result<serde_json::Value, String> {
    let (key, secret) = KEY
        .zip(SECRET)
        .ok_or("Last.fm is not set up in this build")?;
    #[allow(deprecated)] // ring, as for audio downloads
    let _ = rustls::crypto::ring::default_provider().install_default();
    params.insert("method".into(), method.into());
    params.insert("api_key".into(), key.into());
    let sig = signature(&params, secret);
    params.insert("api_sig".into(), sig);
    params.insert("format".into(), "json".into());
    let mut response = ureq::post(API)
        .config()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .build()
        .send_form(params.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .map_err(|_| "retry")?;
    let text = response.body_mut().read_to_string().map_err(|_| "retry")?;
    let body: serde_json::Value = serde_json::from_str(&text).map_err(|_| "retry")?;
    match body["error"].as_i64() {
        None => Ok(body),
        Some(9) => Err("session".into()),
        // Service offline, temporarily unavailable, or too many requests.
        Some(8 | 11 | 16 | 29) => Err("retry".into()),
        Some(_) => Err(body["message"].as_str().unwrap_or("Last.fm refused").into()),
    }
}

async fn background<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn lastfm_ready() -> bool {
    KEY.is_some() && SECRET.is_some()
}

/// Opens Last.fm's approval page and returns the token to finish with.
#[tauri::command]
pub async fn lastfm_start(app: AppHandle) -> Result<String, String> {
    let token = background(|| {
        let body = call("auth.getToken", BTreeMap::new())?;
        body["token"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| "retry".into())
    })
    .await?;
    let key = KEY.unwrap_or_default();
    app.opener()
        .open_url(
            format!("https://www.last.fm/api/auth/?api_key={key}&token={token}"),
            None::<&str>,
        )
        .map_err(|e| e.to_string())?;
    Ok(token)
}

/// Returns the user name and their session key, once they have approved the token.
#[tauri::command]
pub async fn lastfm_finish(token: String) -> Result<(String, String), String> {
    background(move || {
        let body = call("auth.getSession", BTreeMap::from([("token".into(), token)]))?;
        let session = &body["session"];
        Ok((
            session["name"].as_str().ok_or("retry")?.into(),
            session["key"].as_str().ok_or("retry")?.into(),
        ))
    })
    .await
}

/// `now` shows the song as playing; otherwise up to 50 finished plays are scrobbled.
#[tauri::command]
pub async fn lastfm_send(session: String, now: bool, plays: Vec<Play>) -> Result<(), String> {
    background(move || {
        let mut params = BTreeMap::from([("sk".to_string(), session)]);
        for (i, p) in plays.into_iter().take(50).enumerate() {
            let at = if now { String::new() } else { format!("[{i}]") };
            params.insert(format!("artist{at}"), p.artist);
            params.insert(format!("track{at}"), p.track);
            if !p.album.is_empty() {
                params.insert(format!("album{at}"), p.album);
            }
            if p.duration > 0 {
                params.insert(format!("duration{at}"), p.duration.to_string());
            }
            if !now {
                params.insert(format!("timestamp{at}"), p.timestamp.to_string());
            }
        }
        call(
            if now {
                "track.updateNowPlaying"
            } else {
                "track.scrobble"
            },
            params,
        )
        .map(|_| ())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_parameters_in_name_order() {
        let params = BTreeMap::from([("b".into(), "2".into()), ("a".into(), "1".into())]);
        assert_eq!(
            signature(&params, "s"),
            format!("{:x}", md5::compute("a1b2s"))
        );
    }
}
