use rodio::{Decoder, OutputStreamBuilder, Sink};
use serde::Serialize;
use std::{
    fs::File,
    sync::{
        atomic::{AtomicU64, Ordering::Relaxed},
        mpsc::{self, Sender},
        Arc,
    },
    time::Duration,
};
use tauri::{AppHandle, State};
use tokio::sync::oneshot;

#[derive(Serialize, Default)]
pub struct Info {
    position: f64,
    ended: bool,
    paused: bool,
}
type Reply = Result<Info, String>;
struct Request {
    action: String,
    path: Option<String>,
    value: f64,
    reply: oneshot::Sender<Reply>,
}
pub struct Player(Sender<Request>);

impl Player {
    pub fn start() -> Self {
        let (tx, rx) = mpsc::channel::<Request>();
        std::thread::spawn(move || {
            // Hold the platform audio stream only while local playback needs it.
            let mut stream = None;
            let mut sink: Option<Sink> = None;
            let mut clock: Arc<AtomicU64> = Arc::default();
            while let Ok(msg) = rx.recv() {
                let result = (|| -> Reply {
                    let v = msg.value;
                    if msg.action == "stop" {
                        sink = None;
                        stream = None;
                        return Ok(Info::default());
                    }
                    if let Some(path) = msg.path {
                        sink = None;
                        let file = File::open(path).map_err(|e| e.to_string())?;
                        let decoder = Decoder::try_from(file).map_err(|e| e.to_string())?;
                        if stream.is_none() {
                            stream = Some(
                                OutputStreamBuilder::open_default_stream()
                                    .map_err(|e| e.to_string())?,
                            );
                        }
                        let next = Sink::connect_new(stream.as_ref().unwrap().mixer());
                        next.set_volume(v.clamp(0., 1.) as f32);
                        let song = crate::effects::Effects::new(decoder);
                        clock = song.clock();
                        next.append(crate::equalizer::Equalized::new(song));
                        sink = Some(next);
                    }
                    let track = sink.as_ref().ok_or("No audio loaded")?;
                    match msg.action.as_str() {
                        "play" => track.play(),
                        "pause" => track.pause(),
                        "volume" => track.set_volume(v.clamp(0., 1.) as f32),
                        "seek" => track
                            .try_seek(Duration::try_from_secs_f64(v).map_err(|e| e.to_string())?)
                            .map_err(|e| e.to_string())?,
                        "load" | "state" => (),
                        _ => return Err("Unknown audio action".into()),
                    }
                    Ok(Info {
                        position: f64::from_bits(clock.load(Relaxed)),
                        ended: track.empty(),
                        paused: track.is_paused(),
                    })
                })();
                let _ = msg.reply.send(result);
            }
        });
        Self(tx)
    }
}

/// What a song's file really holds, in kbps.
#[tauri::command]
pub async fn bitrate(path: String) -> Result<Option<u32>, String> {
    use lofty::file::AudioFile;
    tauri::async_runtime::spawn_blocking(move || {
        let file = lofty::read_from_path(path).map_err(|e| e.to_string())?;
        Ok(file.properties().audio_bitrate())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn audio(
    app: AppHandle,
    state: State<'_, Player>,
    action: String,
    id: Option<i64>,
    value: Option<f64>,
    path: Option<String>,
) -> Reply {
    let path = if action == "load" {
        match path {
            // A direct file path (e.g. a cached YouTube song) instead of a library row.
            Some(path) => Some(path),
            None => Some(
                sqlx::query_scalar("SELECT locator FROM tracks WHERE id=? AND source='local'")
                    .bind(id)
                    .fetch_one(&crate::pool(&app).await?)
                    .await
                    .map_err(|e| e.to_string())?,
            ),
        }
    } else {
        None
    };
    let (reply, rx) = oneshot::channel();
    state
        .0
        .send(Request {
            action,
            path,
            value: value.unwrap_or_default(),
            reply,
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}
