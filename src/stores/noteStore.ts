import { create } from 'zustand';
import {
  deriveFolderPath,
  type NoteMetadataRecord,
} from '../features/database/frontmatterProps';
import {
  computeBacklinks,
  resolveNoteByTarget,
  type BacklinkWithContext,
} from '../features/links/wikiLinkParser';
import { useFolderSyncStore } from '../features/sync/folderSyncStore';
import {
  detectExternalDiskConflict,
  requestWsTicket,
  syncManager,
  type YjsMetadataPatch,
  type YjsNoteSession,
} from '../features/sync/yjsBridge';
import { DEFAULT_TEMPLATES } from '../features/templates/defaultTemplates';
import { renderTemplate, type NoteTemplate } from '../features/templates/templateEngine';
import {
  SaveConflictError,
  VaultMismatchError,
  getSavedVaultPath,
  vaultAdapter,
} from '../lib/vaultAdapter';
import type { NoteDocument, UpdateNoteMetadataPayload } from '../types';

let vaultSwitchEpoch = 0;
let activeEditorFlusher: (() => Promise<void>) | null = null;

export function registerEditorFlusher(flusher: (() => Promise<void>) | null): void {
  activeEditorFlusher = flusher;
}

export async function flushPendingEditorSave(): Promise<void> {
  if (!activeEditorFlusher) return;
  try {
    await activeEditorFlusher();
  } catch {
    // Save errors are surfaced via store conflictMessage
  }
}

function tagsEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function buildRemoteMetadataDiff(
  remoteMeta: YjsMetadataPatch,
  currentMeta: NoteMetadataRecord | undefined
): Omit<UpdateNoteMetadataPayload, 'filePath' | 'expectedHash' | 'vaultId'> | null {
  const patch: Omit<UpdateNoteMetadataPayload, 'filePath' | 'expectedHash' | 'vaultId'> = {};
  let hasDiff = false;

  if (remoteMeta.title !== undefined && remoteMeta.title !== currentMeta?.title) {
    patch.title = remoteMeta.title;
    hasDiff = true;
  }
  if (remoteMeta.status !== undefined && remoteMeta.status !== currentMeta?.status) {
    patch.status = remoteMeta.status;
    hasDiff = true;
  }
  if (remoteMeta.dueDate !== undefined && remoteMeta.dueDate !== (currentMeta?.dueDate ?? null)) {
    patch.dueDate = remoteMeta.dueDate;
    hasDiff = true;
  }
  if (remoteMeta.assignee !== undefined && remoteMeta.assignee !== (currentMeta?.assignee ?? null)) {
    patch.assignee = remoteMeta.assignee;
    hasDiff = true;
  }
  if (remoteMeta.tags !== undefined && !tagsEqual(remoteMeta.tags, currentMeta?.tags)) {
    patch.tags = remoteMeta.tags;
    hasDiff = true;
  }

  return hasDiff ? patch : null;
}

interface NoteState {
  vaultId: string | null;
  vaultPath: string;
  vaultReady: boolean;
  notes: NoteDocument[];
  metadataRecords: NoteMetadataRecord[];
  folders: string[];
  selectedFolder: string | null;
  activeNoteId: string | null;
  templates: NoteTemplate[];
  backlinks: BacklinkWithContext[];
  isSaving: boolean;
  lastSavedAt: number | null;
  conflictMessage: string | null;
  quickOpenVisible: boolean;

  initVault: (rootPath?: string) => Promise<void>;
  refreshIndexState: () => Promise<void>;
  refreshChangedPaths: (paths: string[]) => Promise<void>;
  chooseVaultFolder: () => Promise<void>;
  setSelectedFolder: (folderPath: string | null) => void;
  clearConflict: () => void;
  selectNote: (noteId: string) => void;
  createNote: (
    title?: string,
    initialContent?: string,
    folderPath?: string | null
  ) => Promise<NoteDocument>;
  saveNoteContent: (noteId: string, content: string, title?: string) => Promise<void>;
  updateActiveContent: (content: string, title?: string) => Promise<void>;
  updateMetadata: (
    noteId: string,
    patch: Omit<UpdateNoteMetadataPayload, 'filePath' | 'expectedHash' | 'vaultId'>
  ) => Promise<void>;
  applyRemoteNoteChange: (params: {
    vaultId: string;
    noteId: string;
    remoteContent: string;
    remoteMeta: YjsMetadataPatch;
    divergedLocal?: string | null;
    session?: YjsNoteSession | null;
    boundEpoch?: number;
  }) => Promise<void>;
  renameActiveNote: (newTitle: string) => Promise<number>;
  openOrCreateWikiLink: (targetText: string) => Promise<NoteDocument>;
  linkMentionInNote: (
    sourceNoteId: string,
    matchedText: string,
    targetTitle: string
  ) => Promise<void>;
  applyTemplateToNewNote: (templateId: string, customTitle?: string) => Promise<NoteDocument>;
  setQuickOpenVisible: (visible: boolean) => void;
}

async function ensureSyncedNoteSession(params: {
  vaultId: string;
  epoch: number;
  note: NoteDocument;
  readOnly?: boolean;
  getCurrentVaultId: () => string | null;
}): Promise<YjsNoteSession | null> {
  const existing = syncManager.getSession(params.vaultId, params.note.id);
  if (existing && !existing.isDisposed) {
    if (params.readOnly !== undefined) existing.setReadOnly(params.readOnly);
    return existing;
  }

  const persisted = await vaultAdapter.loadYjsState(params.note.id, params.vaultId);
  if (
    params.epoch !== vaultSwitchEpoch ||
    params.getCurrentVaultId() !== params.vaultId
  ) {
    return null;
  }

  return syncManager.getOrCreateSession({
    vaultId: params.vaultId,
    noteId: params.note.id,
    readOnly: params.readOnly,
    persistedState: persisted ? new Uint8Array(persisted.stateBlob) : null,
    pendingDiskContent: params.note.content,
    lastExportedHash: persisted?.lastExportedHash ?? params.note.contentHash,
    onPersist: (stateBlob, lastHash) => {
      if (
        params.epoch !== vaultSwitchEpoch ||
        params.getCurrentVaultId() !== params.vaultId
      ) {
        return;
      }
      void vaultAdapter
        .saveYjsState({
          vaultId: params.vaultId,
          noteId: params.note.id,
          stateBlob: Array.from(stateBlob),
          lastExportedHash: lastHash,
        })
        .catch(() => {
          // ignore persistence errors after vault switch
        });
    },
  });
}

export const useNoteStore = create<NoteState>((set, get) => ({
  vaultId: null,
  vaultPath: '~/Documents/LinkNote-Demo',
  vaultReady: false,
  notes: [],
  metadataRecords: [],
  folders: [],
  selectedFolder: null,
  activeNoteId: null,
  templates: DEFAULT_TEMPLATES,
  backlinks: [],
  isSaving: false,
  lastSavedAt: null,
  conflictMessage: null,
  quickOpenVisible: false,

  initVault: async (rootPath?: string) => {
    // Issue 08 Fix: Flush any pending editor autosave before switching Vaults.
    await flushPendingEditorSave();

    // Critical 04 Fix: Tear down all active WebSockets/Yjs sessions and invalidate
    // in-flight async operations BEFORE switching to the new Vault.
    const myEpoch = ++vaultSwitchEpoch;
    syncManager.switchVault(null);
    useFolderSyncStore.getState().setActiveVaultId(null);
    useFolderSyncStore.getState().setSyncStatus('offline');

    if (vaultAdapter.isTauri()) {
      const targetPath = rootPath ?? getSavedVaultPath();
      if (!targetPath) {
        if (myEpoch !== vaultSwitchEpoch) return;
        set({
          vaultId: null,
          vaultPath: 'Vault 폴더를 선택하세요',
          vaultReady: false,
          notes: [],
          metadataRecords: [],
          folders: [],
          selectedFolder: null,
          activeNoteId: null,
          backlinks: [],
        });
        return;
      }
      try {
        const { info, notes } = await vaultAdapter.openVault(targetPath);
        if (myEpoch !== vaultSwitchEpoch) return;
        const [metadataRecords, folders] = await Promise.all([
          vaultAdapter.listNoteMetadata(null, notes),
          vaultAdapter.listFolders(notes),
        ]);
        if (myEpoch !== vaultSwitchEpoch) return;

        syncManager.switchVault(info.vaultId);
        // Issue 05 & 06 Fix: Bind sync store to this Vault ID & hydrate token from OS Keychain
        useFolderSyncStore.getState().setActiveVaultId(info.vaultId);
        void useFolderSyncStore.getState().hydrateAuthToken();
        const first = notes[0] ?? null;
        set({
          vaultId: info.vaultId,
          vaultPath: info.rootPath,
          vaultReady: true,
          notes,
          metadataRecords,
          folders,
          selectedFolder: null,
          activeNoteId: first?.id ?? null,
          backlinks: first ? computeBacklinks(first, notes) : [],
          conflictMessage: null,
        });
        if (first) get().selectNote(first.id);
      } catch {
        if (myEpoch !== vaultSwitchEpoch) return;
        set({
          vaultId: null,
          vaultPath: 'Vault 폴더를 선택하세요',
          vaultReady: false,
          notes: [],
          metadataRecords: [],
          folders: [],
          selectedFolder: null,
          activeNoteId: null,
          backlinks: [],
        });
      }
      return;
    }

    const { info, notes } = await vaultAdapter.openVault(
      rootPath ?? '~/Documents/LinkNote-Demo'
    );
    if (myEpoch !== vaultSwitchEpoch) return;
    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, notes),
      vaultAdapter.listFolders(notes),
    ]);
    if (myEpoch !== vaultSwitchEpoch) return;

    syncManager.switchVault(info.vaultId);
    useFolderSyncStore.getState().setActiveVaultId(info.vaultId);
    const first = notes[0] ?? null;
    set({
      vaultId: info.vaultId,
      vaultPath: info.rootPath,
      vaultReady: true,
      notes,
      metadataRecords,
      folders,
      selectedFolder: null,
      activeNoteId: first?.id ?? null,
      backlinks: first ? computeBacklinks(first, notes) : [],
      conflictMessage: null,
    });
    if (first) get().selectNote(first.id);
  },

  refreshIndexState: async () => {
    const { vaultId, vaultPath, vaultReady, activeNoteId } = get();
    if (!vaultReady || !vaultId) return;
    const myEpoch = vaultSwitchEpoch;
    const { info, notes } = await vaultAdapter.openVault(vaultPath);
    if (myEpoch !== vaultSwitchEpoch || info.vaultId !== vaultId) return;
    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, notes),
      vaultAdapter.listFolders(notes),
    ]);
    if (myEpoch !== vaultSwitchEpoch || get().vaultId !== vaultId) return;
    const active = notes.find((n) => n.id === activeNoteId) ?? notes[0] ?? null;
    set({
      notes,
      metadataRecords,
      folders,
      activeNoteId: active?.id ?? null,
      backlinks: active ? computeBacklinks(active, notes) : [],
    });
  },

  /**
   * Issue 13 Fix: Incrementally applies only the paths reported by the file watcher
   * instead of re-opening the entire Vault and re-indexing all N documents.
   */
  refreshChangedPaths: async (paths: string[]) => {
    const { vaultId, vaultReady } = get();
    if (!vaultReady || !vaultId) return;
    if (!paths || paths.length === 0) {
      await get().refreshIndexState();
      return;
    }

    const myEpoch = vaultSwitchEpoch;
    const result = await vaultAdapter.syncPaths(paths);
    if (myEpoch !== vaultSwitchEpoch || get().vaultId !== vaultId) return;

    const removedSet = new Set(result.removedPaths);
    const updatedByPath = new Map(result.updated.map((doc) => [doc.filePath, doc]));
    const updatedById = new Map(result.updated.map((doc) => [doc.id, doc]));

    const nextNotes: NoteDocument[] = [];
    const seenIds = new Set<string>();
    for (const existing of get().notes) {
      if (removedSet.has(existing.filePath)) continue;
      const replacement = updatedById.get(existing.id) ?? updatedByPath.get(existing.filePath);
      if (replacement) {
        if (!seenIds.has(replacement.id)) {
          nextNotes.push(replacement);
          seenIds.add(replacement.id);
        }
      } else {
        nextNotes.push(existing);
        seenIds.add(existing.id);
      }
    }
    for (const doc of result.updated) {
      if (!seenIds.has(doc.id)) {
        nextNotes.unshift(doc);
        seenIds.add(doc.id);
      }
    }

    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);
    if (myEpoch !== vaultSwitchEpoch || get().vaultId !== vaultId) return;

    const currentActiveId = get().activeNoteId;
    const active = nextNotes.find((n) => n.id === currentActiveId) ?? nextNotes[0] ?? null;
    set({
      notes: nextNotes,
      metadataRecords,
      folders,
      activeNoteId: active?.id ?? null,
      backlinks: active ? computeBacklinks(active, nextNotes) : [],
    });
  },

  chooseVaultFolder: async () => {
    const picked = await vaultAdapter.pickVaultDirectory();
    if (!picked) return;
    await get().initVault(picked);
  },

  setSelectedFolder: (folderPath: string | null) => set({ selectedFolder: folderPath }),

  clearConflict: () => set({ conflictMessage: null }),

  selectNote: (noteId: string) => {
    const { notes, vaultId, activeNoteId: prevActiveNoteId } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target) return;

    // Issue 08 Fix: Flush any pending edit for the previous note before switching.
    if (prevActiveNoteId && prevActiveNoteId !== target.id) {
      void flushPendingEditorSave();
    }

    // Issue 17 Fix: persist & release inactive note's live WS before activating new note
    if (vaultId && prevActiveNoteId && prevActiveNoteId !== target.id) {
      syncManager.deactivateNote(vaultId, prevActiveNoteId);
    }
    if (vaultId) {
      syncManager.setActiveNote(vaultId, target.id);
    }

    set({
      activeNoteId: target.id,
      backlinks: computeBacklinks(target, notes),
      conflictMessage: null,
    });

    if (!vaultId) return;
    const boundVaultId = vaultId;
    const boundEpoch = vaultSwitchEpoch;
    const folderPath = deriveFolderPath(target.filePath);
    const syncStore = useFolderSyncStore.getState();
    // Issue 05 Fix: Look up folder sync config strictly scoped to boundVaultId
    const cfg = syncStore.getFolderConfig(folderPath, boundVaultId);
    if (cfg.syncMode === 'local_only') return;

    const isReadOnlyConfig = cfg.role === 'reader';

    void (async () => {
      const session = await ensureSyncedNoteSession({
        vaultId: boundVaultId,
        epoch: boundEpoch,
        note: target,
        readOnly: isReadOnlyConfig,
        getCurrentVaultId: () => get().vaultId,
      });
      if (!session || session.isDisposed) return;
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      const latestSyncStore = useFolderSyncStore.getState();
      if (latestSyncStore.authToken && cfg.spaceId) {
        const folderId = cfg.folderId ?? (folderPath || 'root');
        let ticketRes: {
          ticket: string;
          expiresAt: number;
          role: 'reader' | 'editor' | 'admin';
        };
        try {
          // Issue 06 Fix: Obtain short-lived single-use WS ticket using Authorization header
          ticketRes = await requestWsTicket({
            serverUrl: latestSyncStore.serverUrl,
            spaceId: cfg.spaceId,
            folderId,
            docId: target.id,
            authToken: latestSyncStore.authToken,
          });
        } catch {
          if (boundEpoch === vaultSwitchEpoch && get().vaultId === boundVaultId) {
            latestSyncStore.setSyncStatus('offline');
          }
          return;
        }
        if (session.isDisposed || boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) {
          return;
        }

        const effectiveReadOnly = isReadOnlyConfig || ticketRes.role === 'reader';
        session.setReadOnly(effectiveReadOnly);

        session.connectWebSocket({
          serverUrl: latestSyncStore.serverUrl,
          spaceId: cfg.spaceId,
          folderId,
          ticket: ticketRes.ticket,
          readOnly: effectiveReadOnly,
          onStatusChange: (status) => {
            if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
            useFolderSyncStore.getState().setSyncStatus(status);
          },
          onRemoteChange: (remoteContent, remoteMeta, divergedLocal) => {
            if (
              session.isDisposed ||
              boundEpoch !== vaultSwitchEpoch ||
              get().vaultId !== boundVaultId
            ) {
              return;
            }
            void get().applyRemoteNoteChange({
              vaultId: boundVaultId,
              noteId: target.id,
              remoteContent,
              remoteMeta,
              divergedLocal,
              session,
              boundEpoch,
            });
          },
        });
      }
    })();
  },

  /**
   * Issues 07 & 12 Fix:
   * - Accepts empty string `""` as a valid remote document body (remote full deletion).
   * - Compares against the CURRENT saved note & metadata in store (never initial snapshot).
   * - Routes remote writes through `contentHash` validation; on external disk conflict,
   *   preserves BOTH the external disk edit (as an atomic conflict copy) and the remote state.
   * - Persists remote metadata changes (status, dueDate, assignee, tags, title) to disk.
   */
  applyRemoteNoteChange: async ({
    vaultId: boundVaultId,
    noteId,
    remoteContent,
    remoteMeta,
    divergedLocal = null,
    session = null,
    boundEpoch = vaultSwitchEpoch,
  }) => {
    if (
      (session && session.isDisposed) ||
      boundEpoch !== vaultSwitchEpoch ||
      get().vaultId !== boundVaultId
    ) {
      return;
    }

    const latest = get().notes.find((n) => n.id === noteId);
    if (!latest) return;

    const syncStore = useFolderSyncStore.getState();
    const folderPath = deriveFolderPath(latest.filePath);

    try {
      // Preserve diverged pre-join local draft as conflict copy if server already had content
      if (divergedLocal !== null && divergedLocal !== remoteContent) {
        const conflictDoc = await vaultAdapter.createNote({
          vaultId: boundVaultId,
          folderPath: folderPath || null,
          title: `${latest.title} (충돌 사본)`,
          content: divergedLocal,
        });
        syncStore.addConflict({
          noteId: latest.id,
          filePath: latest.filePath,
          conflictFilePath: conflictDoc.filePath,
          diskContent: divergedLocal,
          detectedAt: Date.now(),
        });
      }

      // Check if disk changed externally since last export before writing remote update
      if (session) {
        const extConflict = detectExternalDiskConflict({
          filePath: latest.filePath,
          diskHash: latest.contentHash,
          lastExportedHash: session.lastExportedHash,
          diskContent: latest.content,
        });
        if (extConflict && latest.content !== remoteContent) {
          const conflictDoc = await vaultAdapter.createNote({
            vaultId: boundVaultId,
            folderPath: folderPath || null,
            title: `${latest.title} (충돌 사본)`,
            content: extConflict.diskContent,
          });
          syncStore.addConflict({
            noteId: latest.id,
            filePath: latest.filePath,
            conflictFilePath: conflictDoc.filePath,
            diskContent: extConflict.diskContent,
            detectedAt: Date.now(),
          });
        }
      }

      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      const latestMeta = get().metadataRecords.find((m) => m.noteId === latest.id);
      const contentChanged = remoteContent !== latest.content;
      const metaPatch = buildRemoteMetadataDiff(remoteMeta, latestMeta);

      if (!contentChanged && !metaPatch) {
        return;
      }

      let currentDoc: NoteDocument = latest;
      let conflictCopyCreated = false;

      if (contentChanged) {
        try {
          currentDoc = await vaultAdapter.saveNote(
            currentDoc.filePath,
            remoteMeta.title ?? undefined,
            remoteContent,
            currentDoc.id,
            currentDoc.contentHash,
            boundVaultId
          );
        } catch (err) {
          if (err instanceof SaveConflictError) {
            // Issue 07 Fix: Disk was modified externally after latest was loaded.
            // Preserve the external disk edit as a conflict copy, then apply remote
            // state against the fresh disk hash so NEITHER version is lost.
            const diskDoc = await vaultAdapter.readNote(currentDoc.filePath);
            if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

            if (diskDoc.content !== remoteContent) {
              const conflictDoc = await vaultAdapter.createNote({
                vaultId: boundVaultId,
                folderPath: folderPath || null,
                title: `${diskDoc.title} (충돌 사본)`,
                content: diskDoc.content,
              });
              conflictCopyCreated = true;
              syncStore.addConflict({
                noteId: diskDoc.id,
                filePath: diskDoc.filePath,
                conflictFilePath: conflictDoc.filePath,
                diskContent: diskDoc.content,
                detectedAt: Date.now(),
              });
            }

            currentDoc = await vaultAdapter.saveNote(
              diskDoc.filePath,
              remoteMeta.title ?? undefined,
              remoteContent,
              diskDoc.id,
              diskDoc.contentHash,
              boundVaultId
            );
          } else {
            throw err;
          }
        }
      }

      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      let updatedMetaRecord: NoteMetadataRecord | null = null;
      if (metaPatch) {
        try {
          updatedMetaRecord = await vaultAdapter.updateNoteMetadata({
            vaultId: boundVaultId,
            filePath: currentDoc.filePath,
            ...metaPatch,
            expectedHash: currentDoc.contentHash,
          });
        } catch (err) {
          if (err instanceof SaveConflictError) {
            const diskDoc = await vaultAdapter.readNote(currentDoc.filePath);
            if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
            if (!conflictCopyCreated) {
              const conflictDoc = await vaultAdapter.createNote({
                vaultId: boundVaultId,
                folderPath: folderPath || null,
                title: `${diskDoc.title} (충돌 사본)`,
                content: diskDoc.content,
              });
              syncStore.addConflict({
                noteId: diskDoc.id,
                filePath: diskDoc.filePath,
                conflictFilePath: conflictDoc.filePath,
                diskContent: diskDoc.content,
                detectedAt: Date.now(),
              });
            }
            updatedMetaRecord = await vaultAdapter.updateNoteMetadata({
              vaultId: boundVaultId,
              filePath: diskDoc.filePath,
              ...metaPatch,
              expectedHash: diskDoc.contentHash,
            });
          } else {
            throw err;
          }
        }
        if (updatedMetaRecord) {
          currentDoc = {
            ...currentDoc,
            title: updatedMetaRecord.title,
            contentHash: updatedMetaRecord.contentHash,
            updatedAt: updatedMetaRecord.updatedAt,
          };
        }
      }

      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      if (session && !session.isDisposed) {
        session.setLastExportedHash(currentDoc.contentHash);
      }

      const updatedNotes = get().notes.map((n) =>
        n.id === currentDoc.id ? currentDoc : n
      );
      const metadataRecords = updatedMetaRecord
        ? get().metadataRecords.map((m) =>
            m.noteId === updatedMetaRecord!.noteId ? updatedMetaRecord! : m
          )
        : await vaultAdapter.listNoteMetadata(null, updatedNotes);
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      set({
        notes: updatedNotes,
        metadataRecords,
        lastSavedAt: currentDoc.updatedAt,
        conflictMessage: conflictCopyCreated
          ? `외부 수정 충돌이 감지되어 충돌 사본을 보존했습니다: ${currentDoc.filePath}`
          : get().conflictMessage,
      });
    } catch (err) {
      if (err instanceof VaultMismatchError) return;
      if (err instanceof SaveConflictError) {
        set({ conflictMessage: err.message });
      }
    }
  },

  createNote: async (
    title = '제목 없는 노트',
    initialContent?: string,
    folderPath?: string | null
  ) => {
    const boundVaultId = get().vaultId;
    const boundEpoch = vaultSwitchEpoch;
    const cleanTitle = title.trim() || '제목 없는 노트';
    const folder = folderPath ?? get().selectedFolder;

    // Critical 01 Fix: Use dedicated atomic create_note command (never saveNote!)
    const saved = await vaultAdapter.createNote({
      vaultId: boundVaultId,
      folderPath: folder,
      title: cleanTitle,
      content: initialContent ?? null,
    });

    if (boundVaultId && boundEpoch === vaultSwitchEpoch && get().vaultId === boundVaultId) {
      const noteFolder = deriveFolderPath(saved.filePath);
      if (useFolderSyncStore.getState().isFolderSynced(noteFolder, boundVaultId)) {
        const session = await ensureSyncedNoteSession({
          vaultId: boundVaultId,
          epoch: boundEpoch,
          note: saved,
          getCurrentVaultId: () => get().vaultId,
        });
        if (session && !session.isDisposed) {
          session.bootstrapBrandNewNote(saved.content);
          session.setLastExportedHash(saved.contentHash);
        }
      }
    }

    if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) {
      return saved;
    }

    const nextNotes = [saved, ...get().notes];
    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);
    if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) {
      return saved;
    }

    set({
      notes: nextNotes,
      metadataRecords,
      folders,
      activeNoteId: saved.id,
      backlinks: computeBacklinks(saved, nextNotes),
      lastSavedAt: saved.updatedAt,
      conflictMessage: null,
    });

    return saved;
  },

  /**
   * Issue 08 Fix: Saves a captured (noteId, content) snapshot directly to the
   * intended note even if activeNoteId changed while a debounced save was pending.
   */
  saveNoteContent: async (noteId: string, content: string, title?: string) => {
    const { notes, vaultId } = get();
    const current = notes.find((n) => n.id === noteId);
    if (!current || !vaultId) return;

    const boundVaultId = vaultId;
    const boundEpoch = vaultSwitchEpoch;
    const folderPath = deriveFolderPath(current.filePath);
    const syncStore = useFolderSyncStore.getState();
    const cfg = syncStore.getFolderConfig(folderPath, boundVaultId);
    const isSynced = cfg.syncMode !== 'local_only';

    set({ isSaving: true });
    try {
      let contentToWrite = content;
      let session: YjsNoteSession | null = null;

      if (isSynced) {
        session = await ensureSyncedNoteSession({
          vaultId: boundVaultId,
          epoch: boundEpoch,
          note: current,
          readOnly: cfg.role === 'reader',
          getCurrentVaultId: () => get().vaultId,
        });
        if (!session || session.isDisposed) {
          set({ isSaving: false });
          return;
        }

        const conflict = detectExternalDiskConflict({
          filePath: current.filePath,
          diskHash: current.contentHash,
          lastExportedHash: session.lastExportedHash,
          diskContent: current.content,
        });
        if (conflict) {
          const conflictDoc = await vaultAdapter.createNote({
            vaultId: boundVaultId,
            folderPath: folderPath || null,
            title: `${current.title} (충돌 사본)`,
            content: conflict.diskContent,
          });
          syncStore.addConflict({
            noteId: current.id,
            filePath: current.filePath,
            conflictFilePath: conflictDoc.filePath,
            diskContent: conflict.diskContent,
            detectedAt: Date.now(),
          });
        }
        session.applyLocalContent(content);
        if (title !== undefined) session.applyLocalMetadata({ title });
        contentToWrite = session.isReadOnly ? content : session.getContent();
      }

      // Critical 02 & 04 Fix: Only send explicit title when changed; always pass
      // expectedHash and boundVaultId so existing frontmatter is preserved & vault is verified.
      const saved = await vaultAdapter.saveNote(
        current.filePath,
        title,
        contentToWrite,
        current.id,
        current.contentHash,
        boundVaultId
      );
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) {
        return;
      }
      if (session && !session.isDisposed) {
        session.setLastExportedHash(saved.contentHash);
      }

      const updatedNotes = get().notes.map((n) => (n.id === saved.id ? saved : n));
      const metadataRecords = await vaultAdapter.listNoteMetadata(null, updatedNotes);
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) {
        return;
      }

      const activeNoteNow = updatedNotes.find((n) => n.id === get().activeNoteId) ?? null;
      set({
        notes: updatedNotes,
        metadataRecords,
        isSaving: false,
        lastSavedAt: saved.updatedAt,
        conflictMessage: null,
        backlinks: activeNoteNow ? computeBacklinks(activeNoteNow, updatedNotes) : get().backlinks,
      });
    } catch (err) {
      if (err instanceof VaultMismatchError) {
        set({ isSaving: false });
        return;
      }
      if (err instanceof SaveConflictError) {
        set({
          isSaving: false,
          conflictMessage: err.message,
        });
        return;
      }
      set({ isSaving: false });
      throw err;
    }
  },

  updateActiveContent: async (content: string, title?: string) => {
    const activeId = get().activeNoteId;
    if (!activeId) return;
    await get().saveNoteContent(activeId, content, title);
  },

  updateMetadata: async (noteId, patch) => {
    const { notes, vaultId } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target || !vaultId) return;

    const boundVaultId = vaultId;
    const boundEpoch = vaultSwitchEpoch;
    const folderPath = deriveFolderPath(target.filePath);
    const syncStore = useFolderSyncStore.getState();
    const cfg = syncStore.getFolderConfig(folderPath, boundVaultId);
    const isSynced = cfg.syncMode !== 'local_only';

    try {
      let session: YjsNoteSession | null = null;
      if (isSynced) {
        session = await ensureSyncedNoteSession({
          vaultId: boundVaultId,
          epoch: boundEpoch,
          note: target,
          readOnly: cfg.role === 'reader',
          getCurrentVaultId: () => get().vaultId,
        });
        session?.applyLocalMetadata(patch);
      }

      const updatedRecord = await vaultAdapter.updateNoteMetadata({
        vaultId: boundVaultId,
        filePath: target.filePath,
        ...patch,
        expectedHash: target.contentHash,
      });
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) {
        return;
      }

      // Issues 10 & 19 Fix: Apply authoritative backend-returned metadata AND the
      // new contentHash immediately to both `notes`, `metadataRecords`, and the Yjs
      // session so consecutive body edits never fail with stale-hash SaveConflictError.
      set((state) => ({
        notes: state.notes.map((n) =>
          n.id === updatedRecord.noteId
            ? {
                ...n,
                title: updatedRecord.title,
                contentHash: updatedRecord.contentHash,
                updatedAt: updatedRecord.updatedAt,
              }
            : n
        ),
        metadataRecords: state.metadataRecords.map((m) =>
          m.noteId === updatedRecord.noteId ? updatedRecord : m
        ),
        lastSavedAt: updatedRecord.updatedAt,
        conflictMessage: null,
      }));

      if (session && !session.isDisposed) {
        session.setLastExportedHash(updatedRecord.contentHash);
      }
    } catch (err) {
      if (err instanceof VaultMismatchError) return;
      set({
        conflictMessage: err instanceof Error ? err.message : '메타데이터 저장 실패',
      });
    }
  },

  renameActiveNote: async (newTitle: string) => {
    const { notes, activeNoteId, vaultId } = get();
    const current = notes.find((n) => n.id === activeNoteId);
    if (!current || !vaultId) return 0;

    const result = await vaultAdapter.renameNote(current.filePath, newTitle, vaultId);
    await get().refreshIndexState();
    set({
      activeNoteId: result.note.id,
      lastSavedAt: result.note.updatedAt,
    });
    return result.updatedBacklinkCount;
  },

  openOrCreateWikiLink: async (targetText: string) => {
    const { notes, selectNote, createNote } = get();
    const existing = resolveNoteByTarget(notes, targetText);
    if (existing) {
      selectNote(existing.id);
      return notes.find((n) => n.id === existing.id)!;
    }

    const baseTitle = targetText.includes('|')
      ? targetText.split('|')[0].trim()
      : targetText.trim();
    const cleanTitle = baseTitle.split('/').pop() || baseTitle;
    return createNote(cleanTitle);
  },

  linkMentionInNote: async (sourceNoteId: string, matchedText: string, targetTitle: string) => {
    const { notes, activeNoteId, vaultId } = get();
    const source = notes.find((n) => n.id === sourceNoteId);
    if (!source || !vaultId) return;

    const idx = source.content.normalize('NFC').indexOf(matchedText.normalize('NFC'));
    if (idx === -1) return;

    const updatedContent =
      source.content.slice(0, idx) +
      `[[${targetTitle}]]` +
      source.content.slice(idx + matchedText.length);

    const saved = await vaultAdapter.saveNote(
      source.filePath,
      undefined,
      updatedContent,
      source.id,
      source.contentHash,
      vaultId
    );

    const updatedNotes = get().notes.map((n) => (n.id === saved.id ? saved : n));
    const metadataRecords = await vaultAdapter.listNoteMetadata(null, updatedNotes);
    const active = updatedNotes.find((n) => n.id === activeNoteId) ?? null;

    set({
      notes: updatedNotes,
      metadataRecords,
      lastSavedAt: saved.updatedAt,
      backlinks: active ? computeBacklinks(active, updatedNotes) : get().backlinks,
    });
  },

  applyTemplateToNewNote: async (templateId: string, customTitle?: string) => {
    const { templates, createNote } = get();
    const template = templates.find((t) => t.id === templateId) ?? templates[0];
    const title =
      customTitle?.trim() ||
      `${template.name} (${new Date().toISOString().slice(0, 10)})`;
    const rendered = renderTemplate(template.content, {
      title,
      author: '선교회 멤버',
    });
    return createNote(title, rendered);
  },

  setQuickOpenVisible: (visible: boolean) => set({ quickOpenVisible: visible }),
}));
