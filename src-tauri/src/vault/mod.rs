pub mod frontmatter;

use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use uuid::Uuid;

use crate::db;
use frontmatter::{normalize_nfc, resolve_safe_path, Frontmatter};

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("Invalid path: {0}")]
    InvalidPath(String),
    #[error("Path escapes vault root: {0}")]
    PathEscape(String),
    #[error("Note not found: {0}")]
    NotFound(String),
    #[error("Save conflict: {0}")]
    Conflict(String),
    #[error("Invalid UTF-8 in note: {0}")]
    InvalidUtf8(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub root_path: String,
    pub note_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    pub id: String,
    pub file_path: String,
    pub title: String,
    pub content_hash: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDocument {
    #[serde(flatten)]
    pub meta: NoteMeta,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub note_id: String,
    pub title: String,
    pub file_path: String,
    pub snippet: String,
    pub rank: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacklinkItem {
    pub source_note_id: String,
    pub source_title: String,
    pub source_file_path: String,
    pub target_text: String,
    pub position: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNotePayload {
    pub file_path: String,
    pub content: String,
    pub expected_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNoteResult {
    pub note: NoteMeta,
    pub conflict: bool,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn mtime_millis(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or_else(now_millis)
}

pub struct VaultState {
    root: PathBuf,
    db_path: PathBuf,
    conn: Connection,
}

impl VaultState {
    /// Open a vault, placing its derived SQLite index in the app data dir.
    pub fn open(root: &Path) -> Result<Self, VaultError> {
        let data_dir = default_index_dir();
        Self::open_with_data_dir(root, &data_dir)
    }

    pub fn open_with_data_dir(root: &Path, data_dir: &Path) -> Result<Self, VaultError> {
        if !root.exists() {
            return Err(VaultError::InvalidPath(format!(
                "Vault root does not exist: {}",
                root.display()
            )));
        }
        let canonical_root = fs::canonicalize(root)?;
        if !canonical_root.is_dir() {
            return Err(VaultError::InvalidPath(format!(
                "Vault root is not a directory: {}",
                root.display()
            )));
        }

        fs::create_dir_all(data_dir)?;
        let key = sha256_hex(canonical_root.to_string_lossy().as_bytes());
        let db_path = data_dir.join(format!("{}.db", &key[..24]));
        let conn = db::init_index_db(
            db_path
                .to_str()
                .ok_or_else(|| VaultError::InvalidPath("invalid index database path".into()))?,
        )?;

        let mut state = Self {
            root: canonical_root,
            db_path,
            conn,
        };
        state.sync_index()?;
        Ok(state)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn note_count(&self) -> Result<usize, VaultError> {
        Ok(db::count_notes(&self.conn)?)
    }

    /// Incrementally synchronize the index with files on disk.
    /// Only files whose content hash changed are re-read and re-indexed,
    /// and notes whose files disappeared are removed.
    pub fn sync_index(&mut self) -> Result<usize, VaultError> {
        let files = frontmatter::collect_markdown_files(&self.root)?;
        let mut seen = HashSet::new();

        for path in files {
            let rel_path = frontmatter::relative_path(&self.root, &path);
            seen.insert(rel_path.clone());

            let bytes = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => return Err(VaultError::Io(err)),
            };
            let hash = sha256_hex(&bytes);

            if let Some(existing) = db::existing_hash(&self.conn, &rel_path)? {
                if existing == hash {
                    continue;
                }
            }

            let content = match String::from_utf8(bytes) {
                Ok(content) => content,
                Err(_) => continue,
            };
            let updated_at = fs::metadata(&path)
                .map(|m| mtime_millis(&m))
                .unwrap_or_else(|_| now_millis());
            let (meta, body) = meta_from_content(&rel_path, &content, hash, updated_at);
            db::upsert_note(&mut self.conn, &meta, &body)?;
        }

        let indexed_paths = db::all_note_paths(&self.conn)?;
        for path in indexed_paths {
            if !seen.contains(&path) {
                db::remove_note_by_path(&mut self.conn, &path)?;
            }
        }
        db::resolve_all_links(&self.conn)?;
        Ok(seen.len())
    }

    pub fn list_notes(&mut self) -> Result<Vec<NoteMeta>, VaultError> {
        let files = frontmatter::collect_markdown_files(&self.root)?;
        let mut notes = Vec::new();

        for path in files {
            let rel_path = frontmatter::relative_path(&self.root, &path);
            let bytes = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(_) => continue,
            };
            let content = match String::from_utf8(bytes.clone()) {
                Ok(content) => content,
                Err(_) => continue,
            };
            let hash = sha256_hex(&bytes);
            let updated_at = fs::metadata(&path)
                .map(|m| mtime_millis(&m))
                .unwrap_or_else(|_| now_millis());
            let (meta, _) = meta_from_content(&rel_path, &content, hash, updated_at);
            notes.push(meta);
        }

        notes.sort_by(|a, b| a.file_path.cmp(&b.file_path));
        Ok(notes)
    }

    pub fn read_note(&mut self, file_path: &str) -> Result<NoteDocument, VaultError> {
        let target = resolve_safe_path(&self.root, file_path)?;
        let rel_path = frontmatter::relative_path(&self.root, &target);
        let bytes = match fs::read(&target) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Err(VaultError::NotFound(file_path.to_string()))
            }
            Err(err) => return Err(VaultError::Io(err)),
        };
        if !target.is_file() {
            return Err(VaultError::InvalidPath(format!(
                "not a regular note file: {file_path}"
            )));
        }
        let content = String::from_utf8(bytes.clone())
            .map_err(|_| VaultError::InvalidUtf8(file_path.to_string()))?;
        let hash = sha256_hex(&bytes);
        let updated_at = fs::metadata(&target)
            .map(|m| mtime_millis(&m))
            .unwrap_or_else(|_| now_millis());
        let (meta, body) = meta_from_content(&rel_path, &content, hash, updated_at);

        let _ = db::upsert_note(&mut self.conn, &meta, &body);

        Ok(NoteDocument { meta, content: body })
    }

    pub fn save_note(&mut self, payload: SaveNotePayload) -> Result<SaveNoteResult, VaultError> {
        let target = resolve_safe_path(&self.root, &payload.file_path)?;
        let rel_path = frontmatter::relative_path(&self.root, &target);

        let existing_bytes = match fs::read(&target) {
            Ok(bytes) => Some(bytes),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
            Err(err) => return Err(VaultError::Io(err)),
        };

        if let Some(expected) = payload.expected_hash.as_deref() {
            let current_hash = existing_bytes.as_ref().map(|b| sha256_hex(b));
            if current_hash.as_deref() != Some(expected) {
                if let Some(existing) = existing_bytes.as_ref() {
                    let existing_content = String::from_utf8_lossy(existing).to_string();
                    let updated_at = fs::metadata(&target)
                        .map(|m| mtime_millis(&m))
                        .unwrap_or_else(|_| now_millis());
                    let current_hash = current_hash.unwrap_or_default();
                    let (note, _) =
                        meta_from_content(&rel_path, &existing_content, current_hash, updated_at);
                    return Ok(SaveNoteResult {
                        note,
                        conflict: true,
                    });
                }
                return Err(VaultError::Conflict(format!(
                    "note file no longer exists: {}",
                    payload.file_path
                )));
            }
        }

        let existing_content = existing_bytes
            .as_ref()
            .map(|b| String::from_utf8_lossy(b).to_string());
        let existing_split = existing_content.as_deref().map(Frontmatter::split);
        let payload_split = Frontmatter::split(&payload.content);

        let existing_id = existing_split
            .as_ref()
            .and_then(|s| s.frontmatter.linknote_id());
        let payload_id = payload_split.frontmatter.linknote_id();
        let id = existing_id
            .or(payload_id)
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let mut fm = if payload_split.has_frontmatter {
            payload_split.frontmatter.clone()
        } else if let Some(split) = &existing_split {
            split.frontmatter.clone()
        } else {
            Frontmatter::default()
        };
        fm.set_linknote_id(&id);

        let body = payload_split.body.to_string();
        let file_content = fm.render(&body);

        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        // Re-validate after directory creation so a newly resolved path still
        // stays within the vault root.
        let target = resolve_safe_path(&self.root, &rel_path)?;
        atomic_write(&target, &file_content)?;

        let hash = sha256_hex(file_content.as_bytes());
        let updated_at = now_millis();
        let note = NoteMeta {
            id,
            file_path: rel_path.clone(),
            title: derive_title(&fm, &rel_path, &body),
            content_hash: hash,
            updated_at,
        };
        db::upsert_note(&mut self.conn, &note, &body)?;

        Ok(SaveNoteResult {
            note,
            conflict: false,
        })
    }

    pub fn search_notes(&mut self, query: &str) -> Result<Vec<SearchResult>, VaultError> {
        self.sync_index()?;
        Ok(db::search_notes(&self.conn, query)?)
    }

    pub fn get_backlinks(&mut self, note_id: &str) -> Result<Vec<BacklinkItem>, VaultError> {
        self.sync_index()?;
        Ok(db::get_backlinks(&self.conn, note_id)?)
    }
}

fn meta_from_content(
    rel_path: &str,
    content: &str,
    content_hash: String,
    updated_at: i64,
) -> (NoteMeta, String) {
    let split = Frontmatter::split(content);
    let id = split
        .frontmatter
        .linknote_id()
        .unwrap_or_else(|| format!("path:{rel_path}"));
    let title = derive_title(&split.frontmatter, rel_path, split.body);
    let meta = NoteMeta {
        id,
        file_path: rel_path.to_string(),
        title,
        content_hash,
        updated_at,
    };
    (meta, split.body.to_string())
}

fn derive_title(fm: &Frontmatter, rel_path: &str, body: &str) -> String {
    if let Some(title) = fm.get("title") {
        let trimmed = title.trim();
        if !trimmed.is_empty() {
            return normalize_nfc(trimmed);
        }
    }
    for line in body.lines() {
        let trimmed = line.trim_start();
        if let Some(heading) = trimmed.strip_prefix("# ") {
            let heading = heading.trim();
            if !heading.is_empty() {
                return normalize_nfc(heading);
            }
        }
    }
    let stem = Path::new(rel_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled");
    normalize_nfc(stem)
}

fn atomic_write(target: &Path, content: &str) -> Result<(), VaultError> {
    let parent = target
        .parent()
        .ok_or_else(|| VaultError::InvalidPath(format!("invalid target: {}", target.display())))?;
    fs::create_dir_all(parent)?;

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("note.md");
    let tmp_name = format!(".{}.{}.tmp", file_name, Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);

    let result = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(content.as_bytes())?;
        if let Ok(meta) = fs::metadata(target) {
            let _ = fs::set_permissions(&tmp_path, meta.permissions());
        }
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp_path, target)?;
        #[cfg(unix)]
        {
            if let Ok(dir) = File::open(parent) {
                let _ = dir.sync_all();
            }
        }
        Ok(())
    })();

    if let Err(err) = result {
        let _ = fs::remove_file(&tmp_path);
        return Err(VaultError::Io(err));
    }
    Ok(())
}

fn default_index_dir() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        #[cfg(target_os = "macos")]
        {
            return PathBuf::from(&home)
                .join("Library")
                .join("Application Support")
                .join("org.linknote.app")
                .join("vault-index");
        }
        #[cfg(not(target_os = "macos"))]
        {
            return PathBuf::from(&home)
                .join(".local")
                .join("share")
                .join("org.linknote.app")
                .join("vault-index");
        }
    }
    std::env::temp_dir()
        .join("org.linknote.app")
        .join("vault-index")
}
