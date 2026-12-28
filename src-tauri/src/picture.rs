// Saves the Wrapped picture to the place picked in the save dialog. PNG files only.
use base64::Engine;

#[tauri::command]
pub fn save_picture(path: String, data: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    if !path.to_lowercase().ends_with(".png") || !bytes.starts_with(b"\x89PNG") {
        return Err("Only PNG pictures can be saved".into());
    }
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}
