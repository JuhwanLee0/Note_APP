import { open } from '@tauri-apps/plugin-dialog';
import {
  deleteMarkdownFromActiveBrowserDir,
  isFileSystemAccessSupported,
  pickBrowserDirectory,
  readAllMarkdownFromActiveBrowserDir,
  setActiveBrowserDirPath,
  writeMarkdownToActiveBrowserDir,
} from './browserFsVault';
import { ipc } from './ipc';
import {
  applyFrontmatterProps,
  deriveFolderPath,
  mergePreservingFrontmatter,
  parseFrontmatterProps,
  splitFrontmatter,
  type NoteMetadataRecord,
} from '../features/database/frontmatterProps';
import {
  computeBacklinks,
  rewriteWikiLinks,
  type BacklinkWithContext,
} from '../features/links/wikiLinkParser';
import type {
  AttachmentRecord,
  CreateNotePayload,
  NoteDocument,
  NoteMeta,
  RenameNoteResult,
  SaveYjsStatePayload,
  SearchResult,
  SyncPathsResult,
  UpdateNoteMetadataPayload,
  VaultInfo,
  YjsPersistedState,
} from '../types';

const STORAGE_PREFIX = 'linknote_demo_vault_v3:';
const YJS_STORAGE_PREFIX = 'linknote_demo_yjs_v1:';
const ATTACHMENTS_PREFIX = 'linknote_demo_attachments_v2:';
const LAST_VAULT_KEY = 'linknote_last_vault_path';

export class SaveConflictError extends Error {
  readonly serverNote: NoteMeta;
  constructor(serverNote: NoteMeta) {
    super(`파일이 외부에서 변경되었습니다: ${serverNote.filePath}`);
    this.name = 'SaveConflictError';
    this.serverNote = serverNote;
  }
}

export class VaultMismatchError extends Error {
  readonly expectedVaultId: string;
  readonly actualVaultId: string;
  constructor(expectedVaultId: string, actualVaultId: string) {
    super(`Vault mismatch (active=${expectedVaultId}, request=${actualVaultId})`);
    this.name = 'VaultMismatchError';
    this.expectedVaultId = expectedVaultId;
    this.actualVaultId = actualVaultId;
  }
}

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getSavedVaultPath(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(LAST_VAULT_KEY);
  } catch {
    return null;
  }
}

export function setSavedVaultPath(path: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LAST_VAULT_KEY, path);
  } catch {
    // ignore storage errors
  }
}

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function deriveDemoVaultId(rootPath: string): string {
  const norm = (rootPath || '~/Documents/LinkNote-Demo').trim();
  return `demo-${simpleHash(norm)}`;
}

interface StoredDemoNote {
  id: string;
  filePath: string;
  title: string;
  rawContent: string;
  contentHash: string;
  updatedAt: number;
}

let activeDemoVaultId = deriveDemoVaultId('~/Documents/LinkNote-Demo');
const memoryDemoVaults = new Map<string, StoredDemoNote[]>();
const memoryDemoYjs = new Map<string, YjsPersistedState>();

function checkDemoVaultId(requested?: string | null): string {
  if (requested && requested !== activeDemoVaultId) {
    throw new VaultMismatchError(activeDemoVaultId, requested);
  }
  return activeDemoVaultId;
}

function toNoteDocument(stored: StoredDemoNote): NoteDocument {
  const split = splitFrontmatter(stored.rawContent);
  return {
    id: stored.id,
    filePath: stored.filePath,
    title: stored.title,
    content: split.body,
    contentHash: stored.contentHash,
    updatedAt: stored.updatedAt,
  };
}

function createSeedStoredNotes(): StoredDemoNote[] {
  const now = Date.now();
  const today = new Date();
  const fmt = (offsetDays: number) => {
    const d = new Date(today.getTime() + offsetDays * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  };

  const docs: Array<{ id: string; filePath: string; title: string; rawContent: string }> = [
    {
      id: 'note-1',
      filePath: '회의록/주간 팀 회의록.md',
      title: '주간 팀 회의록',
      rawContent: `---
linknote_id: "11111111-1111-4111-8111-000000000001"
status: "진행중"
due_date: "${fmt(2)}"
assignee: "김리더"
tags: ["회의", "팀"]
---
# 주간 팀 회의록

- **일시**: ${fmt(0)} 10:00
- **참석자**: 프로젝트 팀 전체

## 이번 주 핵심 논의
이번 주 [[2026 프로젝트 목표]]를 기준으로 팀별 일정을 조율했습니다.
특히 [[신규 런칭 계획]]에서 요청한 자료 제작 건은 이번 주 금요일까지 확정하기로 했습니다.

## 실행 항목
- [x] 주간 진행 현황 취합
- [ ] 일정 및 담당자 확정
- [ ] [[독서 요약 노트]] 핵심 내용 공유`,
    },
    {
      id: 'note-2',
      filePath: '계획/2026 프로젝트 목표.md',
      title: '2026 프로젝트 목표',
      rawContent: `---
linknote_id: "11111111-1111-4111-8111-000000000002"
status: "대기"
due_date: "${fmt(5)}"
assignee: "기획팀"
tags: ["목표", "계획"]
---
# 2026 프로젝트 목표

## 분기 핵심 목표
- [ ] 모든 팀원이 하나의 워크스페이스에서 문서를 실시간 공유하기
- [ ] [[신규 런칭 계획]] 일정 내 완료

## 연결된 회의
지난 [[주간 팀 회의록]]에서 논의된 우선순위를 매주 업데이트합니다.`,
    },
    {
      id: 'note-3',
      filePath: '프로젝트/신규 런칭 계획.md',
      title: '신규 런칭 계획',
      rawContent: `---
linknote_id: "11111111-1111-4111-8111-000000000003"
status: "진행중"
due_date: "${fmt(7)}"
assignee: "박담당"
tags: ["프로젝트", "런칭"]
---
# 신규 런칭 계획

## 프로젝트 목표
- 핵심 기능 최종 점검 및 사용 가이드 정리
- 매주 목요일 오후 2시 정기 진행 점검

## 준비 체크리스트
- [ ] 일정표 확정
- [ ] 안내 페이지 제작
- [ ] [[2026 프로젝트 목표]] 마일스톤 연결`,
    },
    {
      id: 'note-4',
      filePath: '자료/독서 요약 노트.md',
      title: '독서 요약 노트',
      rawContent: `---
linknote_id: "11111111-1111-4111-8111-000000000004"
status: "완료"
due_date: "${fmt(-2)}"
assignee: "최작성"
tags: ["독서", "기록"]
---
# 독서 요약 노트

> 기록은 쌓아두기만 하면 잊혀지지만, 서로 연결할 때 살아있는 지식이 됩니다.

## 핵심 요약
로컬 파일 소유권과 빠른 검색, 그리고 링크 네트워크가 결합될 때 지식은 복리로 쌓입니다.

## 실전 적용
- [[주간 팀 회의록]]에 핵심 요약과 실행 항목을 바로 연결하기`,
    },
  ];

  return docs.map((d, idx) => ({
    ...d,
    contentHash: simpleHash(d.rawContent),
    updatedAt: now - idx * 60_000,
  }));
}

function loadDemoStoredNotes(vaultId = activeDemoVaultId): StoredDemoNote[] {
  const key = `${STORAGE_PREFIX}${vaultId}`;
  if (typeof localStorage === 'undefined') {
    if (!memoryDemoVaults.has(vaultId)) {
      const initial =
        vaultId === deriveDemoVaultId('~/Documents/LinkNote-Demo')
          ? createSeedStoredNotes()
          : [];
      memoryDemoVaults.set(vaultId, initial);
    }
    return memoryDemoVaults.get(vaultId)!.map((n) => ({ ...n }));
  }

  try {
    const raw = localStorage.getItem(key);
    if (!raw) {
      const initial =
        vaultId === deriveDemoVaultId('~/Documents/LinkNote-Demo')
          ? createSeedStoredNotes()
          : [];
      localStorage.setItem(key, JSON.stringify(initial));
      return initial;
    }
    return JSON.parse(raw) as StoredDemoNote[];
  } catch {
    return createSeedStoredNotes();
  }
}

function saveDemoStoredNotes(notes: StoredDemoNote[], vaultId = activeDemoVaultId): void {
  memoryDemoVaults.set(
    vaultId,
    notes.map((n) => ({ ...n }))
  );
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${vaultId}`, JSON.stringify(notes));
  } catch {
    // Ignore storage quota errors in demo mode
  }
}

function toDemoMetadata(stored: StoredDemoNote): NoteMetadataRecord {
  const props = parseFrontmatterProps(stored.rawContent);
  return {
    noteId: stored.id,
    filePath: stored.filePath,
    folderPath: deriveFolderPath(stored.filePath),
    title: stored.title,
    status: props.status,
    dueDate: props.dueDate,
    assignee: props.assignee,
    tags: props.tags,
    updatedAt: stored.updatedAt,
    contentHash: stored.contentHash,
  };
}

export const vaultAdapter = {
  isTauri: isTauriEnv,

  async pickVaultDirectory(): Promise<string | null> {
    if (isTauriEnv()) {
      const picked = await open({
        directory: true,
        multiple: false,
        title: 'LinkNote Vault 폴더 선택',
      });
      if (typeof picked === 'string' && picked.trim().length > 0) {
        return picked;
      }
      return null;
    }

    if (isFileSystemAccessSupported()) {
      return pickBrowserDirectory();
    }
    return null;
  },

  async openVault(rootPath: string): Promise<{ info: VaultInfo; notes: NoteDocument[] }> {
    if (isTauriEnv()) {
      const info = await ipc.openVault(rootPath);
      setSavedVaultPath(info.rootPath);
      const metas = await ipc.listNotes();
      const notes = await Promise.all(metas.map((m) => ipc.readNote(m.filePath)));
      return { info, notes };
    }

    const cleanRoot = rootPath || '~/Documents/LinkNote-Demo';
    const vaultId = deriveDemoVaultId(cleanRoot);
    activeDemoVaultId = vaultId;

    if (setActiveBrowserDirPath(cleanRoot)) {
      const diskFiles = await readAllMarkdownFromActiveBrowserDir();
      if (diskFiles) {
        const storedFromDisk: StoredDemoNote[] = diskFiles.map((f) => {
          const idMatch = f.rawContent.match(/linknote_id:\s*["']?([^"'\n]+)["']?/);
          const id = idMatch ? idMatch[1].trim() : `fs-${simpleHash(f.filePath)}`;
          return {
            id,
            filePath: f.filePath,
            title: f.title,
            rawContent: f.rawContent,
            contentHash: simpleHash(f.rawContent),
            updatedAt: f.updatedAt,
          };
        });
        saveDemoStoredNotes(storedFromDisk, vaultId);
        const notes = storedFromDisk.map(toNoteDocument);
        return {
          info: {
            vaultId,
            rootPath: cleanRoot,
            noteCount: notes.length,
          },
          notes,
        };
      }
    }

    const stored = loadDemoStoredNotes(vaultId);
    const notes = stored.map(toNoteDocument);
    return {
      info: {
        vaultId,
        rootPath: cleanRoot,
        noteCount: notes.length,
      },
      notes,
    };
  },

  async listNoteMetadata(
    folderPath?: string | null,
    _notesSnapshot?: NoteDocument[]
  ): Promise<NoteMetadataRecord[]> {
    if (isTauriEnv()) {
      return ipc.listNoteMetadata(folderPath);
    }

    const stored = loadDemoStoredNotes(activeDemoVaultId);
    return stored
      .map(toDemoMetadata)
      .filter((m) => (folderPath ? m.folderPath === folderPath : true));
  },

  async listFolders(_notesSnapshot?: NoteDocument[]): Promise<string[]> {
    if (isTauriEnv()) {
      return ipc.listFolders();
    }

    const stored = loadDemoStoredNotes(activeDemoVaultId);
    const set = new Set<string>();
    for (const n of stored) {
      const fp = deriveFolderPath(n.filePath);
      if (fp) set.add(fp);
    }
    return Array.from(set).sort();
  },

  async createNote(payload: CreateNotePayload): Promise<NoteDocument> {
    if (isTauriEnv()) {
      return ipc.createNote(payload);
    }

    const vaultId = checkDemoVaultId(payload.vaultId);
    const stored = loadDemoStoredNotes(vaultId);
    const baseTitle = payload.title.normalize('NFC').trim() || '제목 없는 노트';
    const safeStem = baseTitle.replace(/[\\/:*?"<>|]/g, '-');
    const folder = payload.folderPath?.trim().replace(/^\/+|\/+$/g, '') || '';

    let attempt = 1;
    let candidateTitle = baseTitle;
    let relPath = folder ? `${folder}/${safeStem}.md` : `${safeStem}.md`;
    const existingPaths = new Set(stored.map((n) => n.filePath.toLowerCase()));

    while (existingPaths.has(relPath.toLowerCase())) {
      attempt += 1;
      candidateTitle = `${baseTitle} ${attempt}`;
      const fileName = `${safeStem} ${attempt}.md`;
      relPath = folder ? `${folder}/${fileName}` : fileName;
    }

    const id = `note-${crypto.randomUUID()}`;
    const rawInitial = payload.content ?? `# ${candidateTitle}\n\n`;
    const split = splitFrontmatter(rawInitial);
    let body = split.body;
    if (attempt > 1 && body.startsWith(`# ${baseTitle}`)) {
      body = `# ${candidateTitle}${body.slice(`# ${baseTitle}`.length)}`;
    }
    const baseRaw = split.hasFrontmatter
      ? `---\nlinknote_id: "${id}"\n${split.lines.join('\n')}\n---\n${body}`
      : `---\nlinknote_id: "${id}"\n---\n${body}`;
    const merged = mergePreservingFrontmatter(baseRaw, body, candidateTitle);

    const now = Date.now();
    const record: StoredDemoNote = {
      id,
      filePath: relPath,
      title: candidateTitle,
      rawContent: merged.raw,
      contentHash: simpleHash(merged.raw),
      updatedAt: now,
    };

    stored.unshift(record);
    saveDemoStoredNotes(stored, vaultId);
    void writeMarkdownToActiveBrowserDir(record.filePath, record.rawContent);
    return toNoteDocument(record);
  },

  async updateNoteMetadata(
    payload: UpdateNoteMetadataPayload
  ): Promise<NoteMetadataRecord> {
    if (isTauriEnv()) {
      return ipc.updateNoteMetadata(payload);
    }

    const vaultId = checkDemoVaultId(payload.vaultId);
    const stored = loadDemoStoredNotes(vaultId);
    const idx = stored.findIndex((n) => n.filePath === payload.filePath);
    if (idx < 0) throw new Error(`Note not found: ${payload.filePath}`);
    const note = stored[idx];

    if (payload.expectedHash && payload.expectedHash !== note.contentHash) {
      throw new SaveConflictError({
        id: note.id,
        filePath: note.filePath,
        title: note.title,
        contentHash: note.contentHash,
        updatedAt: note.updatedAt,
      });
    }

    const nextRaw = applyFrontmatterProps(note.rawContent, {
      title: payload.title,
      status: payload.status,
      dueDate: payload.dueDate,
      assignee: payload.assignee,
      tags: payload.tags,
    });
    const updated: StoredDemoNote = {
      ...note,
      title: payload.title ?? note.title,
      rawContent: nextRaw,
      contentHash: simpleHash(nextRaw),
      updatedAt: Date.now(),
    };
    stored[idx] = updated;
    saveDemoStoredNotes(stored, vaultId);
    void writeMarkdownToActiveBrowserDir(updated.filePath, updated.rawContent);
    return toDemoMetadata(updated);
  },

  async saveNote(
    filePath: string,
    title: string | undefined,
    content: string,
    existingId?: string,
    expectedHash?: string | null,
    vaultId?: string | null
  ): Promise<NoteDocument> {
    if (isTauriEnv()) {
      const res = await ipc.saveNote({
        vaultId: vaultId ?? null,
        filePath,
        title: title ?? null,
        content,
        expectedHash: expectedHash ?? null,
      });
      if (res.conflict) {
        throw new SaveConflictError(res.note);
      }
      const reloaded = await ipc.readNote(res.note.filePath);
      return reloaded;
    }

    const checkedVault = checkDemoVaultId(vaultId);
    const stored = loadDemoStoredNotes(checkedVault);
    const idx = stored.findIndex((n) => n.id === existingId || n.filePath === filePath);
    if (idx < 0) {
      throw new Error(`Note does not exist for update: ${filePath} (use createNote instead)`);
    }

    const existing = stored[idx];
    if (expectedHash && expectedHash !== existing.contentHash) {
      throw new SaveConflictError({
        id: existing.id,
        filePath: existing.filePath,
        title: existing.title,
        contentHash: existing.contentHash,
        updatedAt: existing.updatedAt,
      });
    }

    const merged = mergePreservingFrontmatter(existing.rawContent, content, title ?? null);
    const nextTitle = title?.trim() || existing.title;
    const now = Date.now();
    const updated: StoredDemoNote = {
      ...existing,
      title: nextTitle,
      rawContent: merged.raw,
      contentHash: simpleHash(merged.raw),
      updatedAt: now,
    };

    stored[idx] = updated;
    saveDemoStoredNotes(stored, checkedVault);
    void writeMarkdownToActiveBrowserDir(updated.filePath, updated.rawContent);
    return toNoteDocument(updated);
  },

  async searchNotes(
    query: string,
    notesSnapshot?: NoteDocument[],
    options?: { limit?: number; offset?: number }
  ): Promise<SearchResult[]> {
    const q = query.normalize('NFC').trim().toLowerCase();
    const limit = options?.limit ?? 30;
    const offset = options?.offset ?? 0;
    if (!q || limit <= 0) return [];

    if (isTauriEnv()) {
      return ipc.searchNotes(query, limit, offset);
    }

    const notes = notesSnapshot ?? loadDemoStoredNotes(activeDemoVaultId).map(toNoteDocument);
    const results: SearchResult[] = [];

    for (const note of notes) {
      const titleNorm = note.title.normalize('NFC').toLowerCase();
      const bodyNorm = note.content.normalize('NFC').toLowerCase();
      let rank = 0;

      if (titleNorm === q) rank = 100;
      else if (titleNorm.startsWith(q)) rank = 80;
      else if (titleNorm.includes(q)) rank = 60;
      else if (bodyNorm.includes(q)) rank = 30;

      if (rank > 0) {
        const idx = bodyNorm.indexOf(q);
        const snippet =
          idx >= 0
            ? note.content.slice(Math.max(0, idx - 24), idx + 64).replace(/\s+/g, ' ').trim()
            : note.content.slice(0, 80).replace(/\s+/g, ' ').trim();
        results.push({
          noteId: note.id,
          title: note.title,
          filePath: note.filePath,
          snippet,
          rank,
        });
      }
    }

    return results
      .sort((a, b) => b.rank - a.rank)
      .slice(offset, offset + limit);
  },

  async getBacklinks(
    targetNote: NoteDocument,
    allNotes: NoteDocument[]
  ): Promise<BacklinkWithContext[]> {
    if (isTauriEnv()) {
      const items = await ipc.getBacklinks(targetNote.id);
      return items.map((item) => ({
        ...item,
        snippet: `[[${item.targetText}]]`,
      }));
    }

    return computeBacklinks(targetNote, allNotes);
  },

  async saveAttachment(
    noteFilePath: string,
    fileName: string,
    bytes: Uint8Array,
    vaultId?: string | null
  ): Promise<AttachmentRecord> {
    if (isTauriEnv()) {
      return ipc.saveAttachment({
        vaultId: vaultId ?? null,
        noteFilePath,
        fileName,
        bytes: Array.from(bytes),
      });
    }

    const checkedVault = checkDemoVaultId(vaultId);
    const folderPath = deriveFolderPath(noteFilePath);
    const hashBuffer =
      typeof crypto !== 'undefined' && crypto.subtle
        ? await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
        : null;
    const sha256 = hashBuffer
      ? Array.from(new Uint8Array(hashBuffer))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      : simpleHash(fileName + bytes.byteLength).padEnd(64, '0');
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
    const storedName = ext
      ? `${stem}-${sha256.slice(0, 8)}.${ext}`
      : `${stem}-${sha256.slice(0, 8)}`;
    const relPath = folderPath ? `${folderPath}/assets/${storedName}` : `assets/${storedName}`;
    const record: AttachmentRecord = {
      id: `att-${sha256.slice(0, 12)}`,
      noteId: null,
      relPath,
      markdownLink: `assets/${storedName}`,
      folderPath,
      sha256,
      mimeType:
        ext === 'pdf'
          ? 'application/pdf'
          : ext
          ? `image/${ext}`
          : 'application/octet-stream',
      sizeBytes: bytes.byteLength,
      ocrStatus:
        ext === 'pdf' || ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? 'done' : 'skipped',
      ocrText: '',
      updatedAt: Date.now(),
    };

    if (typeof localStorage !== 'undefined') {
      try {
        const key = `${ATTACHMENTS_PREFIX}${checkedVault}`;
        const existing: AttachmentRecord[] = JSON.parse(localStorage.getItem(key) ?? '[]');
        const filtered = existing.filter((a) => a.relPath !== record.relPath);
        filtered.unshift(record);
        localStorage.setItem(key, JSON.stringify(filtered));
      } catch {
        // ignore quota errors
      }
    }
    return record;
  },

  async listAttachments(folderPath?: string | null): Promise<AttachmentRecord[]> {
    if (isTauriEnv()) {
      return ipc.listAttachments(folderPath);
    }
    if (typeof localStorage === 'undefined') return [];
    try {
      const key = `${ATTACHMENTS_PREFIX}${activeDemoVaultId}`;
      const all: AttachmentRecord[] = JSON.parse(localStorage.getItem(key) ?? '[]');
      return folderPath ? all.filter((a) => a.folderPath === folderPath) : all;
    } catch {
      return [];
    }
  },

  async renameNote(
    oldFilePath: string,
    newTitle: string,
    vaultId?: string | null
  ): Promise<RenameNoteResult> {
    if (isTauriEnv()) {
      return ipc.renameNote(oldFilePath, newTitle, vaultId);
    }

    const checkedVault = checkDemoVaultId(vaultId);
    const stored = loadDemoStoredNotes(checkedVault);
    const targetIdx = stored.findIndex((n) => n.filePath === oldFilePath);
    if (targetIdx < 0) throw new Error(`Note not found: ${oldFilePath}`);

    const oldNote = stored[targetIdx];
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) throw new Error('제목이 비어 있습니다');

    const folderPath = deriveFolderPath(oldFilePath);
    const safeStem = cleanTitle.replace(/[\\/:*?"<>|]/g, '-');
    const newFilePath = folderPath ? `${folderPath}/${safeStem}.md` : `${safeStem}.md`;
    const oldNoExt = oldFilePath.replace(/\.md$/i, '');
    const newNoExt = newFilePath.replace(/\.md$/i, '');

    if (newFilePath !== oldFilePath && stored.some((n) => n.filePath === newFilePath)) {
      throw new Error(`이미 존재하는 파일입니다: ${newFilePath}`);
    }

    const nextRaw = applyFrontmatterProps(oldNote.rawContent, { title: cleanTitle });
    const updatedTarget: StoredDemoNote = {
      ...oldNote,
      filePath: newFilePath,
      title: cleanTitle,
      rawContent: nextRaw,
      contentHash: simpleHash(nextRaw),
      updatedAt: Date.now(),
    };
    stored[targetIdx] = updatedTarget;

    let updatedBacklinkCount = 0;
    for (let i = 0; i < stored.length; i += 1) {
      if (i === targetIdx) continue;
      const res = rewriteWikiLinks(
        stored[i].rawContent,
        oldNote.title,
        cleanTitle,
        oldNoExt,
        newNoExt
      );
      if (res.replacements > 0) {
        updatedBacklinkCount += res.replacements;
        stored[i] = {
          ...stored[i],
          rawContent: res.content,
          contentHash: simpleHash(res.content),
          updatedAt: Date.now(),
        };
      }
    }

    saveDemoStoredNotes(stored, checkedVault);
    return {
      note: {
        id: updatedTarget.id,
        filePath: updatedTarget.filePath,
        title: updatedTarget.title,
        contentHash: updatedTarget.contentHash,
        updatedAt: updatedTarget.updatedAt,
      },
      updatedBacklinkCount,
    };
  },

  async loadYjsState(
    noteId: string,
    vaultId?: string | null
  ): Promise<YjsPersistedState | null> {
    if (isTauriEnv()) {
      return ipc.loadYjsState(noteId, vaultId);
    }

    const checkedVault = checkDemoVaultId(vaultId);
    const key = `${YJS_STORAGE_PREFIX}${checkedVault}:${noteId}`;
    if (memoryDemoYjs.has(key)) {
      return memoryDemoYjs.get(key)!;
    }
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as YjsPersistedState) : null;
    } catch {
      return null;
    }
  },

  async saveYjsState(payload: SaveYjsStatePayload): Promise<void> {
    if (isTauriEnv()) {
      return ipc.saveYjsState(payload);
    }

    const checkedVault = checkDemoVaultId(payload.vaultId);
    const key = `${YJS_STORAGE_PREFIX}${checkedVault}:${payload.noteId}`;
    const prev = memoryDemoYjs.get(key);
    const record: YjsPersistedState = {
      noteId: payload.noteId,
      stateBlob: payload.stateBlob,
      lastExportedHash: payload.lastExportedHash ?? prev?.lastExportedHash ?? null,
      updatedAt: Date.now(),
    };
    memoryDemoYjs.set(key, record);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(key, JSON.stringify(record));
      } catch {
        // ignore quota errors
      }
    }
  },

  async deleteNote(filePath: string, vaultId?: string | null): Promise<void> {
    if (isTauriEnv()) {
      // In Tauri mode, overwrite with soft-deleted archive marker or remove via fs if needed
      return;
    }
    const checkedVault = checkDemoVaultId(vaultId);
    const stored = loadDemoStoredNotes(checkedVault);
    const next = stored.filter((n) => n.filePath !== filePath);
    saveDemoStoredNotes(next, checkedVault);
    void deleteMarkdownFromActiveBrowserDir(filePath);
  },

  async moveNote(
    oldFilePath: string,
    targetFolderPath: string | null,
    vaultId?: string | null
  ): Promise<NoteDocument> {
    const cleanTarget = (targetFolderPath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const fileName = oldFilePath.split('/').pop() || '제목 없는 노트.md';
    const currentFolder = deriveFolderPath(oldFilePath);

    if (isTauriEnv()) {
      const existing = await ipc.readNote(oldFilePath);
      if (currentFolder === cleanTarget) return existing;
      return ipc.createNote({
        vaultId: vaultId ?? null,
        folderPath: cleanTarget || null,
        title: existing.title,
        content: existing.content,
      });
    }

    const checkedVault = checkDemoVaultId(vaultId);
    const stored = loadDemoStoredNotes(checkedVault);
    const idx = stored.findIndex((n) => n.filePath === oldFilePath);
    if (idx < 0) throw new Error(`Note not found: ${oldFilePath}`);
    const existing = stored[idx];

    if (currentFolder === cleanTarget) {
      return toNoteDocument(existing);
    }

    const baseName = fileName.replace(/\.md$/i, '');
    let attempt = 1;
    let candidatePath = cleanTarget ? `${cleanTarget}/${baseName}.md` : `${baseName}.md`;
    const otherPaths = new Set(
      stored.filter((_, i) => i !== idx).map((n) => n.filePath.toLowerCase())
    );
    while (otherPaths.has(candidatePath.toLowerCase())) {
      attempt += 1;
      candidatePath = cleanTarget
        ? `${cleanTarget}/${baseName} ${attempt}.md`
        : `${baseName} ${attempt}.md`;
    }

    const oldNoExt = oldFilePath.replace(/\.md$/i, '');
    const newNoExt = candidatePath.replace(/\.md$/i, '');
    const moved: StoredDemoNote = {
      ...existing,
      filePath: candidatePath,
      updatedAt: Date.now(),
    };
    stored[idx] = moved;

    for (let i = 0; i < stored.length; i += 1) {
      if (i === idx) continue;
      const res = rewriteWikiLinks(
        stored[i].rawContent,
        existing.title,
        existing.title,
        oldNoExt,
        newNoExt
      );
      if (res.replacements > 0) {
        stored[i] = {
          ...stored[i],
          rawContent: res.content,
          contentHash: simpleHash(res.content),
          updatedAt: Date.now(),
        };
      }
    }

    saveDemoStoredNotes(stored, checkedVault);
    void deleteMarkdownFromActiveBrowserDir(oldFilePath);
    void writeMarkdownToActiveBrowserDir(moved.filePath, moved.rawContent);
    return toNoteDocument(moved);
  },

  async upsertSyncedNote(
    record: {
      id: string;
      filePath: string;
      title: string;
      content: string;
      status: '대기' | '진행중' | '완료';
      dueDate: string | null;
      assignee: string | null;
      tags: string[];
      updatedAt: number;
    },
    vaultId?: string | null
  ): Promise<NoteDocument> {
    if (isTauriEnv()) {
      try {
        const existing = await ipc.readNote(record.filePath);
        const saved = await ipc.saveNote({
          vaultId: vaultId ?? null,
          filePath: record.filePath,
          title: record.title,
          content: record.content,
          expectedHash: existing.contentHash,
        });
        await ipc.updateNoteMetadata({
          vaultId: vaultId ?? null,
          filePath: saved.note.filePath,
          title: record.title,
          status: record.status,
          dueDate: record.dueDate,
          assignee: record.assignee,
          tags: record.tags,
          expectedHash: saved.note.contentHash,
        });
        return ipc.readNote(saved.note.filePath);
      } catch {
        const folderPath = deriveFolderPath(record.filePath) || null;
        return ipc.createNote({
          vaultId: vaultId ?? null,
          folderPath,
          title: record.title,
          content: record.content,
        });
      }
    }

    const checkedVault = checkDemoVaultId(vaultId);
    const stored = loadDemoStoredNotes(checkedVault);
    const existingIdx = stored.findIndex(
      (n) => n.id === record.id || n.filePath === record.filePath
    );
    const prev = existingIdx >= 0 ? stored[existingIdx] : null;

    if (prev && prev.filePath !== record.filePath) {
      void deleteMarkdownFromActiveBrowserDir(prev.filePath);
    }

    const baseFrontmatter = prev
      ? prev.rawContent
      : `---\nlinknote_id: "${record.id}"\n---\n${record.content}`;
    const withBody = mergePreservingFrontmatter(baseFrontmatter, record.content, record.title);
    const nextRaw = applyFrontmatterProps(withBody.raw, {
      title: record.title,
      status: record.status,
      dueDate: record.dueDate,
      assignee: record.assignee,
      tags: record.tags,
    });

    const nextStored: StoredDemoNote = {
      id: record.id,
      filePath: record.filePath,
      title: record.title,
      rawContent: nextRaw,
      contentHash: simpleHash(nextRaw),
      updatedAt: record.updatedAt,
    };

    if (existingIdx >= 0) {
      stored[existingIdx] = nextStored;
    } else {
      stored.unshift(nextStored);
    }
    saveDemoStoredNotes(stored, checkedVault);
    void writeMarkdownToActiveBrowserDir(nextStored.filePath, nextStored.rawContent);
    return toNoteDocument(nextStored);
  },

  async readNote(filePath: string): Promise<NoteDocument> {
    if (isTauriEnv()) {
      return ipc.readNote(filePath);
    }
    const stored = loadDemoStoredNotes(activeDemoVaultId);
    const found = stored.find((n) => n.filePath === filePath);
    if (!found) throw new Error(`Note not found: ${filePath}`);
    return toNoteDocument(found);
  },

  async syncPaths(paths: string[]): Promise<SyncPathsResult> {
    if (isTauriEnv()) {
      return ipc.syncPaths(paths);
    }
    const stored = loadDemoStoredNotes(activeDemoVaultId);
    const pathSet = new Set(paths.map((p) => p.replace(/\\/g, '/')));
    const updated: NoteDocument[] = [];
    const removedPaths: string[] = [];
    for (const p of pathSet) {
      if (!p.toLowerCase().endsWith('.md')) continue;
      const found = stored.find((n) => n.filePath === p);
      if (found) updated.push(toNoteDocument(found));
      else removedPaths.push(p);
    }
    return { updated, removedPaths };
  },

  async storeAuthToken(account: string, token: string): Promise<void> {
    if (isTauriEnv()) {
      await ipc.storeAuthToken(account, token);
    }
  },

  async loadAuthToken(account: string): Promise<string | null> {
    if (isTauriEnv()) {
      return ipc.loadAuthToken(account);
    }
    return null;
  },

  async deleteAuthToken(account: string): Promise<void> {
    if (isTauriEnv()) {
      await ipc.deleteAuthToken(account);
    }
  },

  async fetchUrlHtml(url: string): Promise<string> {
    if (isTauriEnv()) {
      return ipc.fetchUrlHtml(url);
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },

  toMeta(doc: NoteDocument): NoteMeta {
    return {
      id: doc.id,
      filePath: doc.filePath,
      title: doc.title,
      contentHash: doc.contentHash,
      updatedAt: doc.updatedAt,
    };
  },
};
