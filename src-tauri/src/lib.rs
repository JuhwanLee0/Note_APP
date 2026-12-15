pub mod db;
pub mod vault;

use vault::{BacklinkItem, NoteDocument, NoteMeta, SaveNotePayload, SaveNoteResult, SearchResult, VaultInfo};

#[tauri::command]
fn open_vault(root_path: String) -> Result<VaultInfo, String> {
    Ok(VaultInfo {
        root_path,
        note_count: 0,
    })
}

#[tauri::command]
fn list_notes() -> Result<Vec<NoteMeta>, String> {
    Ok(Vec::new())
}

#[tauri::command]
fn read_note(file_path: String) -> Result<NoteDocument, String> {
    Err(format!("Not implemented yet: {file_path}"))
}

#[tauri::command]
fn save_note(payload: SaveNotePayload) -> Result<SaveNoteResult, String> {
    Err(format!("Not implemented yet: {}", payload.file_path))
}

#[tauri::command]
fn search_notes(_query: String) -> Result<Vec<SearchResult>, String> {
    Ok(Vec::new())
}

#[tauri::command]
fn get_backlinks(_note_id: String) -> Result<Vec<BacklinkItem>, String> {
    Ok(Vec::new())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            open_vault,
            list_notes,
            read_note,
            save_note,
            search_notes,
            get_backlinks,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
