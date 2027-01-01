// The app itself. Android loads this as a library; the desktop binary is main.rs.
#[cfg(windows)]
mod adblock;
mod browse;
mod discord;
mod downloads;
mod effects;
mod equalizer;
#[cfg(windows)]
mod glide;
mod lastfm;
mod lyrics;
mod media;
mod net;
mod newer;
mod picture;
mod player;
mod scanner;
mod youtube;
mod ytdl;
use tauri::{AppHandle, Manager};
use tauri_plugin_sql::{DbInstances, DbPool, Migration, MigrationKind};
const DB: &str = "sqlite:cadence.db";
async fn pool(app: &AppHandle) -> Result<sqlx::SqlitePool, String> {
    let state = app.state::<DbInstances>();
    let databases = state.0.read().await;
    match databases.get(DB) {
        Some(DbPool::Sqlite(db)) => Ok(db.clone()),
        _ => Err("Library is not loaded".into()),
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let schema = Migration {
        version: 1,
        description: "Library, settings and playlists",
        sql: include_str!("schema.sql"),
        kind: MigrationKind::Up,
    };
    let numbers = Migration {
        version: 2,
        description: "Track numbers",
        sql: include_str!("numbers.sql"),
        kind: MigrationKind::Up,
    };
    let covers = Migration {
        version: 3,
        description: "Large covers",
        sql: include_str!("covers.sql"),
        kind: MigrationKind::Up,
    };
    let years = Migration {
        version: 4,
        description: "Release years",
        sql: include_str!("years.sql"),
        kind: MigrationKind::Up,
    };
    let downloads = Migration {
        version: 5,
        description: "Offline downloads",
        sql: include_str!("downloads.sql"),
        kind: MigrationKind::Up,
    };
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB, vec![schema, numbers, covers, years, downloads])
                .build(),
        );
    // Android has no yt-dlp binary; this plugin exposes the bundled Python build.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(ytdl::init());
    builder
        .plugin(tauri_plugin_opener::init())
        .manage(player::Player::start())
        .setup(|app| {
            // The session's downloaded audio never survives a restart.
            youtube::clear_audio_cache(app.handle());
            // Updates come from the public releases repository, signed with the updater key.
            #[cfg(any(windows, target_os = "linux"))]
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                adblock::install(&window);
                glide::install(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scanner::scan,
            player::audio,
            player::bitrate,
            browse::youtube_browse,
            equalizer::equalizer,
            effects::effects,
            youtube::youtube,
            youtube::youtube_audio,
            youtube::audio_quality,
            youtube::youtube_video,
            youtube::youtube_cached_audio,
            youtube::youtube_cached_file,
            youtube::reset_audio_cache,
            youtube::youtube_cookie_status,
            youtube::youtube_cookie_header,
            youtube::youtube_forget_cookies,
            downloads::download_track,
            downloads::delete_download,
            downloads::downloads,
            downloads::download_file,
            ytdl::pick_folder,
            ytdl::sync_folders,
            ytdl::pick_files,
            ytdl::now_playing,
            ytdl::bars,
            ytdl::to_back,
            ytdl::save_to_gallery,
            picture::save_picture,
            lastfm::lastfm_ready,
            lastfm::lastfm_start,
            lastfm::lastfm_finish,
            lastfm::lastfm_send,
            lyrics::lyrics,
            media::keep_media,
            media::drop_media,
            net::net,
            net::open_url,
            newer::newer_version,
            newer::download_update,
            discord::discord
        ])
        .build(tauri::generate_context!())
        .expect("Cadence could not start")
        .run(|app, event| {
            // Free the session audio cache when the app closes normally.
            if let tauri::RunEvent::Exit = event {
                youtube::clear_audio_cache(app);
            }
        });
}
