pub mod db;
pub mod vault;

use std::path::Path;
use std::sync::Mutex;

use tauri::State;
use vault::{
    BacklinkItem, NoteDocument, NoteMeta, SaveNotePayload, SaveNoteResult, SearchResult, VaultInfo,
    VaultState,
};

#[derive(Default)]
pub struct AppState {
    pub vault: Mutex<Option<VaultState>>,
}

fn with_vault<T>(
    state: &State<'_, AppState>,
    f: impl FnOnce(&mut VaultState) -> Result<T, vault::VaultError>,
) -> Result<T, String> {
    let mut guard = state
        .vault
        .lock()
        .map_err(|_| "Vault state lock poisoned".to_string())?;
    let vault = guard
        .as_mut()
        .ok_or_else(|| "No vault is open".to_string())?;
    f(vault).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_vault(root_path: String, state: State<'_, AppState>) -> Result<VaultInfo, String> {
    let opened = VaultState::open(Path::new(&root_path)).map_err(|e| e.to_string())?;
    let note_count = opened.note_count().map_err(|e| e.to_string())?;
    let mut guard = state
        .vault
        .lock()
        .map_err(|_| "Vault state lock poisoned".to_string())?;
    *guard = Some(opened);
    Ok(VaultInfo {
        root_path,
        note_count,
    })
}

#[tauri::command]
fn list_notes(state: State<'_, AppState>) -> Result<Vec<NoteMeta>, String> {
    with_vault(&state, |vault| vault.list_notes())
}

#[tauri::command]
fn read_note(file_path: String, state: State<'_, AppState>) -> Result<NoteDocument, String> {
    with_vault(&state, |vault| vault.read_note(&file_path))
}

#[tauri::command]
fn save_note(
    payload: SaveNotePayload,
    state: State<'_, AppState>,
) -> Result<SaveNoteResult, String> {
    with_vault(&state, |vault| vault.save_note(payload))
}

#[tauri::command]
fn search_notes(query: String, state: State<'_, AppState>) -> Result<Vec<SearchResult>, String> {
    with_vault(&state, |vault| vault.search_notes(&query))
}

#[tauri::command]
fn get_backlinks(
    note_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BacklinkItem>, String> {
    with_vault(&state, |vault| vault.get_backlinks(&note_id))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState::default())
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

#[cfg(test)]
mod tests;
