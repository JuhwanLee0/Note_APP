use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use crate::ocr::{OcrError, OcrProvider};

const SWIFT_SOURCE: &str = include_str!("../../resources/linknote_ocr.swift");

pub struct AppleVisionOcr {
    bin_dir: PathBuf,
    compile_lock: Mutex<()>,
}

impl AppleVisionOcr {
    pub fn new(bin_dir: PathBuf) -> Self {
        Self {
            bin_dir,
            compile_lock: Mutex::new(()),
        }
    }

    fn ensure_binary(&self) -> Result<PathBuf, OcrError> {
        let _guard = self
            .compile_lock
            .lock()
            .map_err(|_| OcrError::Failed("OCR compile lock poisoned".into()))?;
        fs::create_dir_all(&self.bin_dir)?;
        let src_path = self.bin_dir.join("linknote_ocr.swift");
        let bin_path = self.bin_dir.join("linknote_ocr");

        let needs_compile = !bin_path.exists()
            || fs::read_to_string(&src_path).ok().as_deref() != Some(SWIFT_SOURCE);

        if needs_compile {
            fs::write(&src_path, SWIFT_SOURCE)?;
            let status = Command::new("/usr/bin/swiftc")
                .arg("-O")
                .arg(&src_path)
                .arg("-o")
                .arg(&bin_path)
                .status()?;
            if !status.success() {
                return Err(OcrError::Failed(format!(
                    "swiftc failed with exit status {status}"
                )));
            }
        }

        Ok(bin_path)
    }
}

impl OcrProvider for AppleVisionOcr {
    fn provider_name(&self) -> &'static str {
        "apple-vision"
    }

    fn extract_text(&self, file_path: &Path) -> Result<String, OcrError> {
        let bin = self.ensure_binary()?;
        let output = Command::new(bin).arg(file_path).output()?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(OcrError::Failed(stderr.trim().to_string()));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
}
