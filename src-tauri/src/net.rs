//! Plain web requests for the streaming sign-in page (`src/streaming.ts`). The page asks Rust
//! instead of fetching itself, so services that refuse the web view's origin still answer.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;
use tauri_plugin_opener::OpenerExt;

/// Sends one request and answers `{status, body}`. An HTTP error status is an answer, not an error.
#[tauri::command]
pub async fn net(
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[allow(deprecated)] // ring, as for audio downloads
        let _ = rustls::crypto::ring::default_provider().install_default();
        let agent = ureq::Agent::new_with_config(
            ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(30)))
                .http_status_as_error(false)
                .build(),
        );
        let method = method.unwrap_or_else(|| "GET".into()).to_uppercase();
        let headers = headers.unwrap_or_default();
        let body = body.unwrap_or_default();
        let mut response = match method.as_str() {
            "POST" | "PUT" | "PATCH" => {
                let mut request = match method.as_str() {
                    "POST" => agent.post(&url),
                    "PUT" => agent.put(&url),
                    _ => agent.patch(&url),
                };
                for (name, value) in &headers {
                    request = request.header(name.as_str(), value.as_str());
                }
                request.send(body.as_str())
            }
            _ => {
                let mut request = match method.as_str() {
                    "DELETE" => agent.delete(&url),
                    _ => agent.get(&url),
                };
                for (name, value) in &headers {
                    request = request.header(name.as_str(), value.as_str());
                }
                request.call()
            }
        }
        .map_err(|e| e.to_string())?;
        let status = response.status().as_u16();
        let text = response
            .body_mut()
            .read_to_string()
            .map_err(|e| e.to_string())?;
        Ok(json!({ "status": status, "body": text }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens a sign-in page in the computer's browser.
#[tauri::command]
pub fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Not a web address".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}
