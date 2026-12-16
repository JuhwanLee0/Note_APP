use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread;

use rusqlite::params;

use crate::db;
use crate::ocr::OcrProvider;
use crate::vault::frontmatter::normalize_nfc;

pub struct OcrJob {
    pub attachment_id: String,
    pub note_id: Option<String>,
    pub abs_path: PathBuf,
    pub db_path: PathBuf,
    pub provider: Arc<dyn OcrProvider>,
}

/// Single-worker bounded background queue so large PDFs never block UI/editor threads.
pub struct OcrWorker {
    tx: Option<Sender<OcrJob>>,
    handle: Option<thread::JoinHandle<()>>,
}

impl OcrWorker {
    pub fn start() -> Self {
        let (tx, rx) = mpsc::channel::<OcrJob>();
        let handle = thread::spawn(move || {
            while let Ok(job) = rx.recv() {
                process_job(&job);
            }
        });
        Self {
            tx: Some(tx),
            handle: Some(handle),
        }
    }

    pub fn enqueue(&self, job: OcrJob) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(job);
        }
    }
}

impl Drop for OcrWorker {
    fn drop(&mut self) {
        self.tx.take();
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn process_job(job: &OcrJob) {
    let Some(db_str) = job.db_path.to_str() else {
        return;
    };
    let Ok(mut conn) = db::init_index_db(db_str) else {
        return;
    };

    let _ = conn.execute(
        "UPDATE attachments SET ocr_status = 'processing' WHERE id = ?1",
        params![job.attachment_id],
    );

    match job.provider.extract_text(&job.abs_path) {
        Ok(text) => {
            let clean = normalize_nfc(text.trim());
            let _ = conn.execute(
                "UPDATE attachments SET ocr_status = 'done', ocr_text = ?1 WHERE id = ?2",
                params![clean, job.attachment_id],
            );
            if let Some(note_id) = &job.note_id {
                let _ = db::refresh_note_ocr_fts(&mut conn, note_id);
            }
        }
        Err(_) => {
            let _ = conn.execute(
                "UPDATE attachments SET ocr_status = 'failed' WHERE id = ?1",
                params![job.attachment_id],
            );
        }
    }
}
