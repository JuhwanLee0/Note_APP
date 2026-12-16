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
  syncManager,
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
  chooseVaultFolder: () => Promise<void>;
  setSelectedFolder: (folderPath: string | null) => void;
  clearConflict: () => void;
  selectNote: (noteId: string) => void;
  createNote: (
    title?: string,
    initialContent?: string,
    folderPath?: string | null
  ) => Promise<NoteDocument>;
  updateActiveContent: (content: string, title?: string) => Promise<void>;
  updateMetadata: (
    noteId: string,
    patch: Omit<UpdateNoteMetadataPayload, 'filePath' | 'expectedHash' | 'vaultId'>
  ) => Promise<void>;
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
  getCurrentVaultId: () => string | null;
}): Promise<YjsNoteSession | null> {
  const existing = syncManager.getSession(params.vaultId, params.note.id);
  if (existing && !existing.isDisposed) return existing;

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
    // Critical 04 Fix: Tear down all active WebSockets/Yjs sessions and invalidate
    // in-flight async operations BEFORE switching to the new Vault.
    const myEpoch = ++vaultSwitchEpoch;
    syncManager.switchVault(null);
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
    const cfg = syncStore.getFolderConfig(folderPath);
    if (cfg.syncMode === 'local_only') return;

    void (async () => {
      const session = await ensureSyncedNoteSession({
        vaultId: boundVaultId,
        epoch: boundEpoch,
        note: target,
        getCurrentVaultId: () => get().vaultId,
      });
      if (!session || session.isDisposed) return;
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      if (syncStore.authToken && cfg.spaceId) {
        session.connectWebSocket({
          serverUrl: syncStore.serverUrl,
          spaceId: cfg.spaceId,
          folderId: cfg.folderId ?? (folderPath || 'root'),
          token: syncStore.authToken,
          onStatusChange: (status) => {
            if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
            syncStore.setSyncStatus(status);
          },
          onRemoteChange: (remoteContent, remoteMeta, divergedLocal) => {
            if (
              session.isDisposed ||
              boundEpoch !== vaultSwitchEpoch ||
              get().vaultId !== boundVaultId
            ) {
              return;
            }
            const latest = get().notes.find((n) => n.id === target.id);
            if (!latest) return;

            void (async () => {
              try {
                // Save diverged pre-join local draft as conflict copy if server already had content
                if (divergedLocal && divergedLocal !== remoteContent) {
                  const conflictDoc = await vaultAdapter.createNote({
                    vaultId: boundVaultId,
                    folderPath: deriveFolderPath(latest.filePath) || null,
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
                const extConflict = detectExternalDiskConflict({
                  filePath: latest.filePath,
                  diskHash: latest.contentHash,
                  lastExportedHash: session.lastExportedHash,
                  diskContent: latest.content,
                });
                if (extConflict && latest.content !== remoteContent) {
                  const conflictDoc = await vaultAdapter.createNote({
                    vaultId: boundVaultId,
                    folderPath: deriveFolderPath(latest.filePath) || null,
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

                if (
                  boundEpoch !== vaultSwitchEpoch ||
                  get().vaultId !== boundVaultId
                ) {
                  return;
                }

                if (remoteContent === latest.content && !remoteMeta.title) return;
                const saved = await vaultAdapter.saveNote(
                  latest.filePath,
                  remoteMeta.title ?? undefined,
                  remoteContent,
                  latest.id,
                  latest.contentHash,
                  boundVaultId
                );
                if (
                  boundEpoch !== vaultSwitchEpoch ||
                  get().vaultId !== boundVaultId
                ) {
                  return;
                }
                session.setLastExportedHash(saved.contentHash);
                const updatedNotes = get().notes.map((n) =>
                  n.id === saved.id ? saved : n
                );
                const metadataRecords = await vaultAdapter.listNoteMetadata(
                  null,
                  updatedNotes
                );
                if (
                  boundEpoch !== vaultSwitchEpoch ||
                  get().vaultId !== boundVaultId
                ) {
                  return;
                }
                set({
                  notes: updatedNotes,
                  metadataRecords,
                  lastSavedAt: saved.updatedAt,
                });
              } catch (err) {
                if (err instanceof VaultMismatchError) return;
                if (err instanceof SaveConflictError) {
                  set({ conflictMessage: err.message });
                }
              }
            })();
          },
        });
      }
    })();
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
      if (useFolderSyncStore.getState().isFolderSynced(noteFolder)) {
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

  updateActiveContent: async (content: string, title?: string) => {
    const { notes, activeNoteId, vaultId } = get();
    const current = notes.find((n) => n.id === activeNoteId);
    if (!current || !vaultId) return;

    const boundVaultId = vaultId;
    const boundEpoch = vaultSwitchEpoch;
    const folderPath = deriveFolderPath(current.filePath);
    const syncStore = useFolderSyncStore.getState();
    const isSynced = syncStore.isFolderSynced(folderPath);

    set({ isSaving: true });
    try {
      let contentToWrite = content;
      let session: YjsNoteSession | null = null;

      if (isSynced) {
        session = await ensureSyncedNoteSession({
          vaultId: boundVaultId,
          epoch: boundEpoch,
          note: current,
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
        contentToWrite = session.getContent();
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

      set({
        notes: updatedNotes,
        metadataRecords,
        isSaving: false,
        lastSavedAt: saved.updatedAt,
        conflictMessage: null,
        backlinks: computeBacklinks(saved, updatedNotes),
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

  updateMetadata: async (noteId, patch) => {
    const { notes, vaultId } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target || !vaultId) return;

    const boundVaultId = vaultId;
    const boundEpoch = vaultSwitchEpoch;
    const folderPath = deriveFolderPath(target.filePath);
    const syncStore = useFolderSyncStore.getState();
    const isSynced = syncStore.isFolderSynced(folderPath);

    try {
      let session: YjsNoteSession | null = null;
      if (isSynced) {
        session = await ensureSyncedNoteSession({
          vaultId: boundVaultId,
          epoch: boundEpoch,
          note: target,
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

      // Issue 19 Fix: Apply authoritative backend-returned metadata immediately to UI state
      set((state) => ({
        metadataRecords: state.metadataRecords.map((m) =>
          m.noteId === updatedRecord.noteId ? updatedRecord : m
        ),
        lastSavedAt: updatedRecord.updatedAt,
      }));

      // Reload fresh hash after metadata write so subsequent body saves have the exact contentHash!
      await get().refreshIndexState();
      const refreshed = get().notes.find((n) => n.id === noteId);
      if (session && refreshed && !session.isDisposed) {
        session.setLastExportedHash(refreshed.contentHash);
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
