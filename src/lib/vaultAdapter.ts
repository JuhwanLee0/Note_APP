import { open } from '@tauri-apps/plugin-dialog';
import { ipc } from './ipc';
import {
  applyFrontmatterProps,
  deriveFolderPath,
  parseFrontmatterProps,
  type NoteMetadataRecord,
} from '../features/database/frontmatterProps';
import {
  computeBacklinks,
  rewriteWikiLinks,
  type BacklinkWithContext,
} from '../features/links/wikiLinkParser';
import type {
  AttachmentRecord,
  NoteDocument,
  NoteMeta,
  RenameNoteResult,
  SearchResult,
  UpdateNoteMetadataPayload,
  VaultInfo,
} from '../types';

const STORAGE_KEY = 'linknote_demo_vault_v2';
const ATTACHMENTS_KEY = 'linknote_demo_attachments_v1';
const LAST_VAULT_KEY = 'linknote_last_vault_path';

export class SaveConflictError extends Error {
  readonly serverNote: NoteMeta;
  constructor(serverNote: NoteMeta) {
    super(`파일이 외부에서 변경되었습니다: ${serverNote.filePath}`);
    this.name = 'SaveConflictError';
    this.serverNote = serverNote;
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

function injectTitleFrontmatter(content: string, title: string): string {
  return applyFrontmatterProps(content, { title });
}

function createSeedNotes(): NoteDocument[] {
  const now = Date.now();
  const today = new Date();
  const fmt = (offsetDays: number) => {
    const d = new Date(today.getTime() + offsetDays * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  };

  const docs: Array<{ id: string; filePath: string; title: string; content: string }> = [
    {
      id: 'note-1',
      filePath: '회의록/선교회 주간 회의록.md',
      title: '선교회 주간 회의록',
      content: `---
status: "진행중"
due_date: "${fmt(2)}"
assignee: "김간사"
tags: ["회의", "선교"]
---
# 선교회 주간 회의록

- **일시**: ${fmt(0)} 10:00
- **참석자**: 사역팀 전체

## 이번 주 핵심 나눔
이번 주 [[2026 기도제목]]을 중심으로 각 팀별 사역 일정을 조율했습니다.
특히 [[전도팀 사역 계획]]에서 요청한 소책자 인쇄 건은 이번 주 금요일까지 확정하기로 했습니다.

## 실행 항목
- [x] 주간 기도제목 취합
- [ ] 캠퍼스 전도 부스 일정 확정
- [ ] [[로마서 12장 설교 노트]] 말씀 요약 공유`,
    },
    {
      id: 'note-2',
      filePath: '기도/2026 기도제목.md',
      title: '2026 기도제목',
      content: `---
status: "대기"
due_date: "${fmt(5)}"
assignee: "중보팀"
tags: ["기도", "공동체"]
---
# 2026 기도제목

## 공동체 기도제목
- [ ] 선교회 모든 지체가 말씀과 기도로 하나 되도록
- [ ] [[전도팀 사역 계획]] 가운데 새 영혼들을 보내주시도록

## 연결된 회의
지난 [[선교회 주간 회의록]]에서 나눈 중보기도 요청을 매주 업데이트합니다.`,
    },
    {
      id: 'note-3',
      filePath: '사역/전도팀 사역 계획.md',
      title: '전도팀 사역 계획',
      content: `---
status: "진행중"
due_date: "${fmt(7)}"
assignee: "박리더"
tags: ["전도", "캠퍼스"]
---
# 전도팀 사역 계획

## 사역 목표
- 캠퍼스 및 지역사회 섬김
- 매주 목요일 오후 2시 정기 전도 모임

## 준비 체크리스트
- [ ] 전도지 500부 준비
- [ ] 간식 및 따뜻한 차 준비
- [ ] [[2026 기도제목]] 중보팀 연결`,
    },
    {
      id: 'note-4',
      filePath: '말씀/로마서 12장 설교 노트.md',
      title: '로마서 12장 설교 노트',
      content: `---
status: "완료"
due_date: "${fmt(-2)}"
assignee: "이목사"
tags: ["설교", "로마서"]
---
# 로마서 12장 설교 노트

> 너희 몸을 하나님이 기뻐하시는 거룩한 산 제물로 드리라 (롬 12:1)

## 핵심 요약
예배는 주일 한 시간이 아니라 삶의 전 영역에서 드리는 순종입니다.

## 사역 적용
- [[선교회 주간 회의록]]에서 나눈 섬김의 태도를 기억하기`,
    },
  ];

  return docs.map((d, idx) => ({
    ...d,
    contentHash: simpleHash(d.content),
    updatedAt: now - idx * 60_000,
  }));
}

function loadDemoNotes(): NoteDocument[] {
  if (typeof localStorage === 'undefined') return createSeedNotes();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedNotes();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    return JSON.parse(raw) as NoteDocument[];
  } catch {
    return createSeedNotes();
  }
}

function saveDemoNotes(notes: NoteDocument[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Ignore storage quota errors in demo mode
  }
}

function toDemoMetadata(note: NoteDocument): NoteMetadataRecord {
  const props = parseFrontmatterProps(note.content);
  return {
    noteId: note.id,
    filePath: note.filePath,
    folderPath: deriveFolderPath(note.filePath),
    title: note.title,
    status: props.status,
    dueDate: props.dueDate,
    assignee: props.assignee,
    tags: props.tags,
    updatedAt: note.updatedAt,
  };
}

export const vaultAdapter = {
  isTauri: isTauriEnv,

  async pickVaultDirectory(): Promise<string | null> {
    if (!isTauriEnv()) return null;
    const picked = await open({
      directory: true,
      multiple: false,
      title: 'LinkNote Vault 폴더 선택',
    });
    if (typeof picked === 'string' && picked.trim().length > 0) {
      return picked;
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

    const notes = loadDemoNotes();
    return {
      info: { rootPath: rootPath || '~/Documents/LinkNote-Demo', noteCount: notes.length },
      notes,
    };
  },

  async listNoteMetadata(
    folderPath?: string | null,
    notesSnapshot?: NoteDocument[]
  ): Promise<NoteMetadataRecord[]> {
    if (isTauriEnv()) {
      return ipc.listNoteMetadata(folderPath);
    }

    const notes = notesSnapshot ?? loadDemoNotes();
    return notes
      .map(toDemoMetadata)
      .filter((m) => (folderPath ? m.folderPath === folderPath : true));
  },

  async listFolders(notesSnapshot?: NoteDocument[]): Promise<string[]> {
    if (isTauriEnv()) {
      return ipc.listFolders();
    }

    const notes = notesSnapshot ?? loadDemoNotes();
    const set = new Set<string>();
    for (const n of notes) {
      const fp = deriveFolderPath(n.filePath);
      if (fp) set.add(fp);
    }
    return Array.from(set).sort();
  },

  async updateNoteMetadata(
    payload: UpdateNoteMetadataPayload
  ): Promise<NoteMetadataRecord> {
    if (isTauriEnv()) {
      return ipc.updateNoteMetadata(payload);
    }

    const notes = loadDemoNotes();
    const idx = notes.findIndex((n) => n.filePath === payload.filePath);
    if (idx < 0) throw new Error(`Note not found: ${payload.filePath}`);
    const note = notes[idx];
    const nextContent = applyFrontmatterProps(note.content, {
      title: payload.title,
      status: payload.status,
      dueDate: payload.dueDate,
      assignee: payload.assignee,
      tags: payload.tags,
    });
    const updated: NoteDocument = {
      ...note,
      title: payload.title ?? note.title,
      content: nextContent,
      contentHash: simpleHash(nextContent),
      updatedAt: Date.now(),
    };
    notes[idx] = updated;
    saveDemoNotes(notes);
    return toDemoMetadata(updated);
  },

  async saveNote(
    filePath: string,
    title: string,
    content: string,
    existingId?: string,
    expectedHash?: string | null
  ): Promise<NoteDocument> {
    if (isTauriEnv()) {
      const contentWithTitle = injectTitleFrontmatter(content, title);
      const res = await ipc.saveNote({
        filePath,
        content: contentWithTitle,
        expectedHash: expectedHash ?? null,
      });
      if (res.conflict) {
        throw new SaveConflictError(res.note);
      }
      const reloaded = await ipc.readNote(res.note.filePath);
      return reloaded;
    }

    const notes = loadDemoNotes();
    const now = Date.now();
    const contentHash = simpleHash(content);
    const idx = notes.findIndex((n) => n.id === existingId || n.filePath === filePath);

    const updated: NoteDocument = {
      id: idx >= 0 ? notes[idx].id : existingId ?? `note-${crypto.randomUUID().slice(0, 8)}`,
      filePath,
      title,
      content,
      contentHash,
      updatedAt: now,
    };

    if (idx >= 0) {
      notes[idx] = updated;
    } else {
      notes.unshift(updated);
    }

    saveDemoNotes(notes);
    return updated;
  },

  async searchNotes(query: string, notesSnapshot?: NoteDocument[]): Promise<SearchResult[]> {
    const q = query.normalize('NFC').trim().toLowerCase();
    if (!q) return [];

    if (isTauriEnv()) {
      return ipc.searchNotes(query);
    }

    const notes = notesSnapshot ?? loadDemoNotes();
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

    return results.sort((a, b) => b.rank - a.rank);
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
    bytes: Uint8Array
  ): Promise<AttachmentRecord> {
    if (isTauriEnv()) {
      return ipc.saveAttachment({
        noteFilePath,
        fileName,
        bytes: Array.from(bytes),
      });
    }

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
    const storedName = ext ? `${stem}-${sha256.slice(0, 8)}.${ext}` : `${stem}-${sha256.slice(0, 8)}`;
    const relPath = folderPath ? `${folderPath}/assets/${storedName}` : `assets/${storedName}`;
    const record: AttachmentRecord = {
      id: `att-${sha256.slice(0, 12)}`,
      noteId: null,
      relPath,
      markdownLink: `assets/${storedName}`,
      folderPath,
      sha256,
      mimeType: ext === 'pdf' ? 'application/pdf' : ext ? `image/${ext}` : 'application/octet-stream',
      sizeBytes: bytes.byteLength,
      ocrStatus: ext === 'pdf' || ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? 'done' : 'skipped',
      ocrText: '',
      updatedAt: Date.now(),
    };

    if (typeof localStorage !== 'undefined') {
      try {
        const existing: AttachmentRecord[] = JSON.parse(
          localStorage.getItem(ATTACHMENTS_KEY) ?? '[]'
        );
        const filtered = existing.filter((a) => a.relPath !== record.relPath);
        filtered.unshift(record);
        localStorage.setItem(ATTACHMENTS_KEY, JSON.stringify(filtered));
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
      const all: AttachmentRecord[] = JSON.parse(localStorage.getItem(ATTACHMENTS_KEY) ?? '[]');
      return folderPath ? all.filter((a) => a.folderPath === folderPath) : all;
    } catch {
      return [];
    }
  },

  async renameNote(oldFilePath: string, newTitle: string): Promise<RenameNoteResult> {
    if (isTauriEnv()) {
      return ipc.renameNote(oldFilePath, newTitle);
    }

    const notes = loadDemoNotes();
    const targetIdx = notes.findIndex((n) => n.filePath === oldFilePath);
    if (targetIdx < 0) throw new Error(`Note not found: ${oldFilePath}`);

    const oldNote = notes[targetIdx];
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) throw new Error('제목이 비어 있습니다');

    const folderPath = deriveFolderPath(oldFilePath);
    const safeStem = cleanTitle.replace(/[\\/:*?"<>|]/g, '-');
    const newFilePath = folderPath ? `${folderPath}/${safeStem}.md` : `${safeStem}.md`;
    const oldNoExt = oldFilePath.replace(/\.md$/i, '');
    const newNoExt = newFilePath.replace(/\.md$/i, '');

    if (newFilePath !== oldFilePath && notes.some((n) => n.filePath === newFilePath)) {
      throw new Error(`이미 존재하는 파일입니다: ${newFilePath}`);
    }

    const updatedTarget: NoteDocument = {
      ...oldNote,
      filePath: newFilePath,
      title: cleanTitle,
      content: applyFrontmatterProps(oldNote.content, { title: cleanTitle }),
      updatedAt: Date.now(),
    };
    updatedTarget.contentHash = simpleHash(updatedTarget.content);
    notes[targetIdx] = updatedTarget;

    let updatedBacklinkCount = 0;
    for (let i = 0; i < notes.length; i += 1) {
      if (i === targetIdx) continue;
      const res = rewriteWikiLinks(
        notes[i].content,
        oldNote.title,
        cleanTitle,
        oldNoExt,
        newNoExt
      );
      if (res.replacements > 0) {
        updatedBacklinkCount += res.replacements;
        notes[i] = {
          ...notes[i],
          content: res.content,
          contentHash: simpleHash(res.content),
          updatedAt: Date.now(),
        };
      }
    }

    saveDemoNotes(notes);
    return { note: this.toMeta(updatedTarget), updatedBacklinkCount };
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
