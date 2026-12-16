import * as Y from 'yjs';
import type { NoteStatus } from '../../types';

export const TAG_SYNC_STEP1 = 0;
export const TAG_SYNC_STEP2 = 1;
export const TAG_UPDATE = 2;

export type SyncMessageTag =
  | typeof TAG_SYNC_STEP1
  | typeof TAG_SYNC_STEP2
  | typeof TAG_UPDATE;

export function encodeFrame(tag: SyncMessageTag, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.byteLength + 1);
  out[0] = tag;
  out.set(payload, 1);
  return out;
}

export function decodeFrame(
  data: ArrayBuffer | Uint8Array
): { tag: SyncMessageTag; payload: Uint8Array } | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < 1) return null;
  const tag = bytes[0];
  if (tag !== TAG_SYNC_STEP1 && tag !== TAG_SYNC_STEP2 && tag !== TAG_UPDATE) {
    return null;
  }
  return { tag, payload: bytes.subarray(1) };
}

export function buildWsUrl(params: {
  serverUrl: string;
  spaceId: string;
  folderId: string;
  docId: string;
  token: string;
}): string {
  const base = params.serverUrl.trim().replace(/\/+$/, '');
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  const url = new URL(
    `${wsBase}/spaces/${encodeURIComponent(params.spaceId)}/folders/${encodeURIComponent(
      params.folderId
    )}/documents/${encodeURIComponent(params.docId)}/ws`
  );
  if (params.token) {
    url.searchParams.set('token', params.token);
  }
  return url.toString();
}

export interface ExternalConflictResult {
  conflictFilePath: string;
  diskContent: string;
}

/**
 * Invariant #1: When a synced note's .md file was edited externally offline
 * (diskHash !== lastExportedHash), never overwrite it. Create a .conflict-<ts>.md copy.
 */
export function detectExternalDiskConflict(params: {
  filePath: string;
  diskHash: string;
  lastExportedHash: string | null;
  diskContent: string;
  nowMs?: number;
}): ExternalConflictResult | null {
  if (!params.lastExportedHash || params.diskHash === params.lastExportedHash) {
    return null;
  }
  const ts = params.nowMs ?? Date.now();
  const conflictFilePath = params.filePath.endsWith('.md')
    ? params.filePath.replace(/\.md$/i, `.conflict-${ts}.md`)
    : `${params.filePath}.conflict-${ts}.md`;
  return {
    conflictFilePath,
    diskContent: params.diskContent,
  };
}

export interface YjsMetadataPatch {
  title?: string;
  status?: NoteStatus;
  dueDate?: string | null;
  assignee?: string | null;
  tags?: string[];
}

/**
 * SSOT CRDT document session for a single note inside a synced folder.
 */
export class YjsNoteSession {
  readonly noteId: string;
  readonly doc: Y.Doc;
  lastExportedHash: string | null = null;
  private socket: WebSocket | null = null;

  constructor(noteId: string, initialContent?: string) {
    this.noteId = noteId;
    this.doc = new Y.Doc();
    if (initialContent !== undefined) {
      this.applyLocalContent(initialContent);
    }
  }

  getContent(): string {
    return this.doc.getText('content').toString();
  }

  getMetadata(): YjsMetadataPatch {
    const meta = this.doc.getMap<unknown>('metadata');
    return {
      title: typeof meta.get('title') === 'string' ? (meta.get('title') as string) : undefined,
      status: typeof meta.get('status') === 'string' ? (meta.get('status') as NoteStatus) : undefined,
      dueDate:
        typeof meta.get('dueDate') === 'string' || meta.get('dueDate') === null
          ? (meta.get('dueDate') as string | null)
          : undefined,
      assignee:
        typeof meta.get('assignee') === 'string' || meta.get('assignee') === null
          ? (meta.get('assignee') as string | null)
          : undefined,
      tags: Array.isArray(meta.get('tags')) ? (meta.get('tags') as string[]) : undefined,
    };
  }

  applyLocalContent(nextContent: string): Uint8Array | null {
    const ytext = this.doc.getText('content');
    const prev = ytext.toString();
    if (prev === nextContent) return null;

    let capturedUpdate: Uint8Array | null = null;
    const listener = (update: Uint8Array, origin: unknown) => {
      if (origin === 'local') capturedUpdate = update;
    };
    this.doc.on('update', listener);
    this.doc.transact(() => {
      // Replace minimal differing slice so concurrent edits merge smoothly
      let prefix = 0;
      const minLen = Math.min(prev.length, nextContent.length);
      while (prefix < minLen && prev[prefix] === nextContent[prefix]) prefix += 1;

      let prevEnd = prev.length;
      let nextEnd = nextContent.length;
      while (
        prevEnd > prefix &&
        nextEnd > prefix &&
        prev[prevEnd - 1] === nextContent[nextEnd - 1]
      ) {
        prevEnd -= 1;
        nextEnd -= 1;
      }

      if (prevEnd > prefix) ytext.delete(prefix, prevEnd - prefix);
      if (nextEnd > prefix) ytext.insert(prefix, nextContent.slice(prefix, nextEnd));
    }, 'local');
    this.doc.off('update', listener);

    if (capturedUpdate && this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(encodeFrame(TAG_UPDATE, capturedUpdate));
    }
    return capturedUpdate;
  }

  applyLocalMetadata(patch: YjsMetadataPatch): Uint8Array | null {
    let capturedUpdate: Uint8Array | null = null;
    const listener = (update: Uint8Array, origin: unknown) => {
      if (origin === 'local') capturedUpdate = update;
    };
    this.doc.on('update', listener);
    this.doc.transact(() => {
      const meta = this.doc.getMap<unknown>('metadata');
      if (patch.title !== undefined) meta.set('title', patch.title);
      if (patch.status !== undefined) meta.set('status', patch.status);
      if (patch.dueDate !== undefined) meta.set('dueDate', patch.dueDate);
      if (patch.assignee !== undefined) meta.set('assignee', patch.assignee);
      if (patch.tags !== undefined) meta.set('tags', patch.tags);
    }, 'local');
    this.doc.off('update', listener);

    if (capturedUpdate && this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(encodeFrame(TAG_UPDATE, capturedUpdate));
    }
    return capturedUpdate;
  }

  /**
   * Handles incoming binary protocol frame from sync-server YjsRoom and returns
   * any response frame (e.g. STEP2 reply to server STEP1) to send back.
   */
  handleRemoteFrame(frameBytes: ArrayBuffer | Uint8Array): Uint8Array | null {
    const frame = decodeFrame(frameBytes);
    if (!frame) return null;

    if (frame.tag === TAG_SYNC_STEP1) {
      const diff = Y.encodeStateAsUpdate(this.doc, frame.payload);
      return encodeFrame(TAG_SYNC_STEP2, diff);
    }

    if (frame.tag === TAG_SYNC_STEP2 || frame.tag === TAG_UPDATE) {
      Y.applyUpdate(this.doc, frame.payload, 'remote');
      return null;
    }

    return null;
  }

  createStep1Frame(): Uint8Array {
    return encodeFrame(TAG_SYNC_STEP1, Y.encodeStateVector(this.doc));
  }

  connectWebSocket(params: {
    serverUrl: string;
    spaceId: string;
    folderId: string;
    token: string;
    onRemoteChange: (content: string, meta: YjsMetadataPatch) => void;
    onStatusChange?: (status: 'connecting' | 'synced' | 'offline') => void;
  }): void {
    this.disconnect();
    if (!params.token || !params.spaceId || typeof WebSocket === 'undefined') return;

    params.onStatusChange?.('connecting');
    const url = buildWsUrl({
      serverUrl: params.serverUrl,
      spaceId: params.spaceId,
      folderId: params.folderId,
      docId: this.noteId,
      token: params.token,
    });
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.socket = ws;

    ws.onopen = () => {
      params.onStatusChange?.('synced');
      ws.send(this.createStep1Frame());
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') return;
      const reply = this.handleRemoteFrame(ev.data as ArrayBuffer);
      if (reply && ws.readyState === WebSocket.OPEN) {
        ws.send(reply);
      }
      params.onRemoteChange(this.getContent(), this.getMetadata());
    };

    ws.onclose = () => {
      if (this.socket === ws) {
        this.socket = null;
        params.onStatusChange?.('offline');
      }
    };
  }

  disconnect(): void {
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore close errors
      }
      this.socket = null;
    }
  }
}

class SyncManager {
  private sessions = new Map<string, YjsNoteSession>();

  getOrCreateSession(noteId: string, initialContent?: string): YjsNoteSession {
    const existing = this.sessions.get(noteId);
    if (existing) return existing;
    const session = new YjsNoteSession(noteId, initialContent);
    this.sessions.set(noteId, session);
    return session;
  }

  disconnectNote(noteId: string): void {
    const session = this.sessions.get(noteId);
    if (session) {
      session.disconnect();
      this.sessions.delete(noteId);
    }
  }

  disconnectAll(): void {
    for (const s of this.sessions.values()) {
      s.disconnect();
    }
    this.sessions.clear();
  }
}

export const syncManager = new SyncManager();
