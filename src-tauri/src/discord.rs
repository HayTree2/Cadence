//! Shows the current song on the person's Discord profile on Linux, through the Discord app running
//! on the same computer. The page builds the card (`src/presence.svelte.ts`); Windows does this in
//! `native/src/discord.cpp`.
use serde_json::Value;

#[cfg(target_os = "linux")]
mod ipc {
    use serde_json::{json, Value};
    use std::io::{self, Read, Write};
    use std::os::unix::net::UnixStream;
    use std::{sync::Mutex, time::Duration};

    static PIPE: Mutex<Option<UnixStream>> = Mutex::new(None);

    fn open() -> Option<UnixStream> {
        let base = std::env::var("XDG_RUNTIME_DIR").unwrap_or_else(|_| "/tmp".into());
        // The usual place, then where the Flatpak and Snap versions of Discord put it.
        ["", "app/com.discordapp.Discord/", "snap.discord/"]
            .iter()
            .flat_map(|dir| (0..10).map(move |n| (dir, n)))
            .find_map(|(dir, n)| {
                let pipe = UnixStream::connect(format!("{base}/{dir}discord-ipc-{n}")).ok()?;
                let wait = Some(Duration::from_secs(5));
                pipe.set_read_timeout(wait).ok()?;
                pipe.set_write_timeout(wait).ok()?;
                Some(pipe)
            })
    }

    /// Sends one message and reads Discord's answer, so that replies never pile up.
    fn exchange(pipe: &mut UnixStream, opcode: u32, body: &Value) -> io::Result<()> {
        let body = body.to_string().into_bytes();
        let mut frame = Vec::with_capacity(body.len() + 8);
        frame.extend_from_slice(&opcode.to_le_bytes());
        frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
        frame.extend(body);
        pipe.write_all(&frame)?;
        let mut head = [0; 8];
        pipe.read_exact(&mut head)?;
        let length = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
        if length > 65536 || u32::from_le_bytes([head[0], head[1], head[2], head[3]]) == 2 {
            return Err(io::Error::other("Discord closed the connection"));
        }
        io::copy(&mut pipe.take(length.into()), &mut io::sink())?;
        Ok(())
    }

    pub fn show(id: &str, activity: Option<Value>) -> Result<(), String> {
        let mut slot = PIPE.lock().map_err(|e| e.to_string())?;
        // Switched off: closing the connection removes the status.
        if id.is_empty() {
            *slot = None;
            return Ok(());
        }
        // Nothing to clear if Cadence never connected.
        if activity.is_none() && slot.is_none() {
            return Ok(());
        }
        let update = json!({"cmd": "SET_ACTIVITY", "nonce": "cadence",
            "args": {"pid": std::process::id(), "activity": activity}});
        // A second try covers Discord having been restarted since the last song.
        for _ in 0..2 {
            if slot.is_none() {
                let Some(mut pipe) = open() else {
                    return Err("Discord is not open".into());
                };
                if exchange(&mut pipe, 0, &json!({"v": 1, "client_id": id})).is_err() {
                    return Err("Discord did not accept the connection".into());
                }
                *slot = Some(pipe);
            }
            match slot.as_mut().map(|pipe| exchange(pipe, 1, &update)) {
                Some(Ok(())) => return Ok(()),
                _ => *slot = None,
            }
        }
        Err("Could not update Discord".into())
    }
}

/// Shows a song, clears the status when there is none, and disconnects when `id` is empty.
#[tauri::command]
pub async fn discord(id: String, activity: Option<Value>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        tauri::async_runtime::spawn_blocking(move || ipc::show(&id, activity))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (id, activity);
        Ok(())
    }
}
