import { useRef, useState } from 'react';
import { Cloud, Download, HardDrive, Upload, X } from 'lucide-react';
import {
  buildVaultBackupBundle,
  downloadBackupBundleFile,
  loadBackupConfig,
  parseBackupBundleJson,
  saveBackupConfig,
  uploadBundleToGoogleDrive,
  type GoogleDriveBackupConfig,
  type VaultBackupBundle,
} from '../../features/backup/googleDriveBackup';
import type { NoteDocument } from '../../types';

interface GoogleDriveBackupModalProps {
  open: boolean;
  vaultPath: string;
  notes: NoteDocument[];
  onClose: () => void;
  onRestoreBundle: (bundle: VaultBackupBundle) => Promise<number>;
}

export function GoogleDriveBackupModal({
  open,
  vaultPath,
  notes,
  onClose,
  onRestoreBundle,
}: GoogleDriveBackupModalProps) {
  const [config, setConfig] = useState<GoogleDriveBackupConfig>(() => loadBackupConfig());
  const [accessTokenInput, setAccessTokenInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const updateConfig = (patch: Partial<GoogleDriveBackupConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveBackupConfig(next);
  };

  const handleDownloadBackup = () => {
    const bundle = buildVaultBackupBundle(vaultPath, notes);
    downloadBackupBundleFile(bundle);
    updateConfig({ lastBackupAt: Date.now(), lastBackupNoteCount: notes.length });
    setStatus(`전체 노트 ${notes.length}건 백업 파일을 다운로드했습니다.`);
  };

  const handleGoogleDriveUpload = async () => {
    const token = accessTokenInput.trim();
    if (!token) {
      setStatus('Google Drive OAuth 액세스 토큰을 입력하거나, 아래 파일 백업을 사용해 주세요.');
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const bundle = buildVaultBackupBundle(vaultPath, notes);
      const uploaded = await uploadBundleToGoogleDrive(token, bundle);
      updateConfig({ lastBackupAt: Date.now(), lastBackupNoteCount: notes.length });
      setStatus(`Google Drive에 백업 완료: ${uploaded.name}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Google Drive 백업에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFile = async (file: File) => {
    setBusy(true);
    setStatus(null);
    try {
      const text = await file.text();
      const bundle = parseBackupBundleJson(text);
      const restoredCount = await onRestoreBundle(bundle);
      setStatus(`백업에서 노트 ${restoredCount}건을 복원했습니다.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '복원에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{ backgroundColor: 'var(--scrim)' }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        style={{ boxShadow: 'var(--shadow-modal)' }}
        className="w-full max-w-lg rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              구글 드라이브 & 전체 백업 · 복원
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-[var(--text-secondary)]">
          노트북 분실·고장에도 자료가 사라지지 않도록 내 구글 드라이브(무료 15GB) 또는 백업 파일로 전체 `.md` 노트를 보관하고 원클릭 복원합니다.
        </p>

        {/* Option 1: Instant File Backup & Restore */}
        <div className="mb-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
          <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
            1. 즉시 전체 백업 / 복원 (구글 드라이브·iCloud 폴더에 저장 가능)
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>전체 백업 저장 ({notes.length}건)</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>백업 파일에서 복원</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleRestoreFile(file);
                e.currentTarget.value = '';
              }}
            />
          </div>
        </div>

        {/* Option 2: Direct Google Drive API Upload */}
        <div className="mb-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Cloud className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>2. Google Drive 직접 업로드 (Drive API v3)</span>
            </span>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={config.includeAttachments}
                onChange={(e) => updateConfig({ includeAttachments: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>첨부파일 참조 포함</span>
            </label>
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              autoComplete="off"
              value={accessTokenInput}
              onChange={(e) => setAccessTokenInput(e.target.value)}
              placeholder="Google OAuth Access Token (drive.file)"
              className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogleDriveUpload()}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              {busy ? '전송 중...' : '드라이브 백업'}
            </button>
          </div>
          {config.lastBackupAt && (
            <div className="mt-2 text-[11px] text-[var(--text-muted)]">
              마지막 백업: {new Date(config.lastBackupAt).toLocaleString('ko-KR')} (
              {config.lastBackupNoteCount}건)
            </div>
          )}
        </div>

        {status && (
          <div className="mb-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">
            {status}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
