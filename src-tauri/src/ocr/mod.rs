pub mod macos_vision;
pub mod worker;

use std::path::Path;
use std::sync::Arc;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum OcrError {
    #[error("OCR IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("OCR provider failed: {0}")]
    Failed(String),
}

pub trait OcrProvider: Send + Sync {
    fn provider_name(&self) -> &'static str;
    fn extract_text(&self, file_path: &Path) -> Result<String, OcrError>;
}

pub struct NoopOcrProvider;

impl OcrProvider for NoopOcrProvider {
    fn provider_name(&self) -> &'static str {
        "noop"
    }

    fn extract_text(&self, _file_path: &Path) -> Result<String, OcrError> {
        Ok(String::new())
    }
}

pub fn default_ocr_provider(bin_dir: &Path) -> Arc<dyn OcrProvider> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos_vision::AppleVisionOcr::new(bin_dir.to_path_buf()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bin_dir;
        Arc::new(NoopOcrProvider)
    }
}
