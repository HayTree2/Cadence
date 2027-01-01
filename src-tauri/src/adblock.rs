//! Best-effort ad blocking for the embedded YouTube player.
//!
//! Normal playback streams audio straight from yt-dlp, so no player (and no ad)
//! is involved. This only matters while the video view is open, where the
//! official embed runs inside WebView2. Requests from the iframe pass through
//! the same WebView2 pipeline as the app's own, so answering the ad endpoints
//! with an empty response keeps them out of the player.
#![cfg(windows)]

use tauri::WebviewWindow;
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment, ICoreWebView2WebResourceRequestedEventArgs, ICoreWebView2_22,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
    },
    WebResourceRequestedEventHandler,
};
use windows_core::{Interface, Result, HSTRING, PWSTR};

/// Narrow on purpose: only YouTube's ad hosts and the endpoints its player polls
/// for ads, so ordinary requests (API search, thumbnails, the app itself) pass.
const FILTERS: &[&str] = &[
    "*doubleclick.net*",
    "*2mdn.net*",
    "*googlesyndication.com*",
    "*googleadservices.com*",
    "*youtube.com/pagead/*",
    "*youtube.com/get_midroll_info*",
    "*youtube.com/api/stats/ads*",
    "*youtube.com/api/stats/atr*",
    "*youtube.com/ptracking*",
];

fn blocked(uri: &str) -> bool {
    let uri = uri.to_ascii_lowercase();
    const HOSTS: [&str; 4] = [
        "doubleclick.net",
        "2mdn.net",
        "googlesyndication.com",
        "googleadservices.com",
    ];
    if HOSTS.iter().any(|h| uri.contains(h)) {
        return true;
    }
    const PATHS: [&str; 5] = [
        "/pagead/",
        "get_midroll_info",
        "/api/stats/ads",
        "/api/stats/atr",
        "/ptracking",
    ];
    (uri.starts_with("https://") || uri.starts_with("http://"))
        && (uri.contains("youtube.com/") || uri.contains("youtu.be/"))
        && PATHS.iter().any(|p| uri.contains(p))
}

unsafe fn take(ptr: PWSTR) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let mut len = 0;
    while *ptr.0.add(len) != 0 {
        len += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(ptr.0, len))
}

unsafe fn handle(
    env: &ICoreWebView2Environment,
    args: Option<ICoreWebView2WebResourceRequestedEventArgs>,
) -> Result<()> {
    let Some(args) = args else {
        return Ok(());
    };
    let request = args.Request()?;
    let mut ptr = PWSTR::null();
    request.Uri(&mut ptr)?;
    let uri = take(ptr);
    if !blocked(&uri) {
        return Ok(());
    }
    // Some ad calls are credentialed XHRs, so a wildcard origin is rejected: echo
    // the requesting page's Origin instead and allow credentials.
    let mut origin = PWSTR::null();
    let origin = request
        .Headers()
        .ok()
        .and_then(|headers| {
            headers
                .GetHeader(&HSTRING::from("Origin"), &mut origin)
                .ok()
        })
        .map(|_| take(origin))
        .filter(|o| !o.is_empty() && o != "null")
        .unwrap_or_else(|| "*".into());
    let headers = HSTRING::from(format!(
        "Access-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Credentials: true\r\n"
    ));
    let response = env.CreateWebResourceResponse(None, 200, &HSTRING::from("OK"), &headers)?;
    args.SetResponse(&response)
}

/// Answers ad requests in the window's WebView2 with an empty 200 response.
/// Failures are ignored: the embed still works, it just shows ads.
pub fn install(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let env = webview.environment();
        // The original filter call misses requests made by iframes
        // (WebView2Feedback#1114), and the embed is an iframe. Prefer the
        // request-source-kinds overload when the runtime is new enough for it.
        let modern = core.cast::<ICoreWebView2_22>().ok();
        for filter in FILTERS {
            let pattern = HSTRING::from(*filter);
            let added = modern.as_ref().is_some_and(|webview| {
                webview
                    .AddWebResourceRequestedFilterWithRequestSourceKinds(
                        &pattern,
                        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                        COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                    )
                    .is_ok()
            });
            if !added {
                let _ = core
                    .AddWebResourceRequestedFilter(&pattern, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
            }
        }
        let mut token = 0i64;
        let _ = core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| handle(&env, args))),
            &mut token,
        );
    });
}
