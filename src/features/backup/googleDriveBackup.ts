import type { NoteDocument } from '../../types';

const BACKUP_CONFIG_KEY = 'linknote_gdrive_backup_v1';

export interface GoogleDriveBackupConfig {
  enabled: boolean;
  includeAttachments: boolean;
  googleClientId: string;
  accessToken: string | null;
  lastBackupAt: number | null;
  lastBackupNoteCount: number;
}

export interface VaultBackupBundle {
  version: 1;
  exportedAt: number;
  vaultPath: string;
  noteCount: number;
  notes: Array<{
    id: string;
    title: string;
    filePath: string;
    content: string;
    updatedAt: number;
  }>;
}

export function loadBackupConfig(): GoogleDriveBackupConfig {
  if (typeof localStorage === 'undefined') {
    return {
      enabled: false,
      includeAttachments: true,
      googleClientId: '',
      accessToken: null,
      lastBackupAt: null,
      lastBackupNoteCount: 0,
    };
  }
  try {
    const raw = localStorage.getItem(BACKUP_CONFIG_KEY);
    if (!raw) throw new Error('empty');
    const parsed = JSON.parse(raw) as Partial<GoogleDriveBackupConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      includeAttachments: parsed.includeAttachments ?? true,
      googleClientId: parsed.googleClientId ?? '',
      accessToken: null, // Never persist OAuth access token in localStorage
      lastBackupAt: parsed.lastBackupAt ?? null,
      lastBackupNoteCount: parsed.lastBackupNoteCount ?? 0,
    };
  } catch {
    return {
      enabled: false,
      includeAttachments: true,
      googleClientId: '',
      accessToken: null,
      lastBackupAt: null,
      lastBackupNoteCount: 0,
    };
  }
}

export function saveBackupConfig(config: GoogleDriveBackupConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const { accessToken: _omit, ...safe } = config;
    void _omit;
    localStorage.setItem(BACKUP_CONFIG_KEY, JSON.stringify(safe));
  } catch {
    // Ignore storage errors
  }
}

export function buildVaultBackupBundle(
  vaultPath: string,
  notes: NoteDocument[]
): VaultBackupBundle {
  return {
    version: 1,
    exportedAt: Date.now(),
    vaultPath,
    noteCount: notes.length,
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      filePath: n.filePath,
      content: n.content,
      updatedAt: n.updatedAt,
    })),
  };
}

export function downloadBackupBundleFile(bundle: VaultBackupBundle): void {
  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date(bundle.exportedAt).toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `linknote-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseBackupBundleJson(raw: string): VaultBackupBundle {
  const parsed = JSON.parse(raw) as Partial<VaultBackupBundle>;
  if (parsed.version !== 1 || !Array.isArray(parsed.notes)) {
    throw new Error('올바른 LinkNote 백업 파일(.json)이 아닙니다.');
  }
  return parsed as VaultBackupBundle;
}

/**
 * Uploads the encrypted/plain JSON Vault backup directly to the user's own
 * Google Drive using Drive REST API v3 (scope: https://www.googleapis.com/auth/drive.file).
 */
export async function uploadBundleToGoogleDrive(
  accessToken: string,
  bundle: VaultBackupBundle
): Promise<{ fileId: string; name: string }> {
  const fileName = `LinkNote_Backup_${new Date(bundle.exportedAt).toISOString().slice(0, 10)}.json`;
  const metadata = {
    name: fileName,
    mimeType: 'application/json',
  };
  const boundary = 'linknote_backup_boundary';
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${JSON.stringify(bundle)}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    throw new Error(`Google Drive 업로드 실패 (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { id: string; name: string };
  return { fileId: data.id, name: data.name };
}
