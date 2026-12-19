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
import {
  normalizeFolderPath,
  registerLogoutCleanup,
  useFolderSyncStore,
} from '../features/sync/folderSyncStore';
import { useTrashAndHistoryStore } from '../features/history/trashAndHistoryStore';
import {
  ensureRemoteFolderOnServer,
  spaceManifestManager,
  type ManifestNoteRecord,
} from '../features/sync/spaceManifest';
import {
  detectExternalDiskConflict,
  requestWsTicket,
  syncManager,
  type YjsMetadataPatch,
  type YjsNoteSession,
} from '../features/sync/yjsBridge';
import { DEFAULT_TEMPLATES } from '../features/templates/defaultTemplates';
import { renderTemplate, type NoteTemplate } from '../features/templates/templateEngine';
import { useTemplateStore } from '../features/templates/templateStore';
import {
  SaveConflictError,
  VaultMismatchError,
  getSavedVaultPath,
  vaultAdapter,
} from '../lib/vaultAdapter';
import type { NoteDocument, UpdateNoteMetadataPayload } from '../types';

let vaultSwitchEpoch = 0;
let activeEditorFlusher: (() => Promise<void>) | null = null;
let manifestReconcileChain: Promise<void> = Promise.resolve();
/** Tracks notes whose current disk contentHash came directly from SpaceManifest (not an offline divergence). */
const manifestSyncedHashes = new Map<string, string>();
/** Tracks synced-folder notes edited locally while the SpaceManifest WebSocket was disconnected. */
const offlineDirtyNoteIds = new Set<string>();
const CUSTOM_FOLDERS_PREFIX = 'linknote_custom_folders_v1:';
const memoryCustomFolders = new Map<string, string[]>();

function loadCustomFolders(vaultId: string): string[] {
  if (typeof localStorage === 'undefined') {
    return memoryCustomFolders.get(vaultId) ?? [];
  }
  try {
    const raw = localStorage.getItem(`${CUSTOM_FOLDERS_PREFIX}${vaultId}`);
    if (!raw) return memoryCustomFolders.get(vaultId) ?? [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return memoryCustomFolders.get(vaultId) ?? [];
  }
}

function saveCustomFolders(vaultId: string, folders: string[]): void {
  memoryCustomFolders.set(vaultId, folders);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${CUSTOM_FOLDERS_PREFIX}${vaultId}`, JSON.stringify(folders));
  } catch {
    // ignore storage quota errors
  }
}

function mergeFoldersWithCustom(vaultId: string, derivedFolders: string[]): string[] {
  const custom = loadCustomFolders(vaultId);
  const merged = new Set<string>();
  for (const fp of [...derivedFolders, ...custom]) {
    const clean = normalizeFolderPath(fp);
    if (clean) merged.add(clean);
  }
  return Array.from(merged).sort((a, b) => a.localeCompare(b, 'ko'));
}

registerLogoutCleanup(() => {
  spaceManifestManager.disconnectAll();
  syncManager.disconnectAll();
  manifestSyncedHashes.clear();
  offlineDirtyNoteIds.clear();
});

function noteInFolderScope(noteFilePath: string, targetFolderPath: string): boolean {
  const noteFolder = normalizeFolderPath(deriveFolderPath(noteFilePath));
  const target = normalizeFolderPath(targetFolderPath);
  if (!target) {
    // Root ('') only matches root-level notes, never named subfolders.
    return noteFolder === '';
  }
  return noteFolder === target || noteFolder.startsWith(`${target}/`);
}

function applySecondaryVaultSyncGuard(vaultId: string, rootPath: string): void {
  const syncStore = useFolderSyncStore.getState();
  if (!syncStore.userEmail || !syncStore.personalSpaceId) return;

  if (
    syncStore.primarySyncedVaultId &&
    syncStore.primarySyncedVaultId !== vaultId &&
    syncStore.vaultAutoSync[vaultId] === undefined
  ) {
    // Pause auto-sync on a newly opened secondary vault until the user explicitly chooses
    syncStore.setVaultAutoSync(vaultId, false);
    syncStore.setPendingVaultSyncPrompt({ vaultId, vaultPath: rootPath });
  } else if (!syncStore.primarySyncedVaultId && syncStore.vaultAutoSync[vaultId] !== false) {
    syncStore.setVaultAutoSync(vaultId, true);
  }
}

function buildManifestRecord(
  note: NoteDocument,
  meta?: NoteMetadataRecord | null
): ManifestNoteRecord {
  const folderPath = deriveFolderPath(note.filePath);
  return {
    id: note.id,
    filePath: note.filePath,
    folderPath,
    title: note.title,
    content: note.content,
    status: meta?.status ?? '대기',
    dueDate: meta?.dueDate ?? null,
    assignee: meta?.assignee ?? null,
    tags: meta?.tags ? [...meta.tags] : [],
    deletedAt: null,
    updatedAt: note.updatedAt,
  };
}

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
  createFolder: (folderName: string) => string | null;
  moveNoteToFolder: (noteId: string, targetFolderPath: string | null) => Promise<void>;
  setSelectedFolder: (folderPath: string | null) => void;
  clearConflict: () => void;
  selectNote: (noteId: string) => void;
  createNote: (
    title?: string,
    initialContent?: string,
    folderPath?: string | null
  ) => Promise<NoteDocument>;
  deleteNote: (noteId: string) => Promise<void>;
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
  toggleNoteExcluded: (
    noteId: string,
    excluded: boolean,
    options?: { removeCloudCopy?: boolean }
  ) => Promise<void>;
  toggleFolderExcluded: (
    folderPath: string,
    excluded: boolean,
    options?: { removeCloudCopies?: boolean }
  ) => Promise<void>;
  toggleFolderTeamShare: (
    folderPath: string,
    shared: boolean,
    options?: { spaceId?: string; role?: 'reader' | 'editor' | 'admin' }
  ) => Promise<void>;
  reconnectSyncNow: () => Promise<void>;
  handleSyncLogout: () => Promise<void>;
  syncActiveManifests: () => Promise<void>;
  reconcileSpaceManifest: (params: {
    vaultId: string;
    spaceId: string;
    entries: ManifestNoteRecord[];
    isInitial: boolean;
    boundEpoch?: number;
  }) => Promise<void>;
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

  const manifestTrusted =
    manifestSyncedHashes.get(`${params.vaultId}:${params.note.id}`) ===
    params.note.contentHash;

  return syncManager.getOrCreateSession({
    vaultId: params.vaultId,
    noteId: params.note.id,
    readOnly: params.readOnly,
    persistedState: persisted ? new Uint8Array(persisted.stateBlob) : null,
    pendingDiskContent: manifestTrusted ? null : params.note.content,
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
    spaceManifestManager.switchVault(null);
    manifestSyncedHashes.clear();
    offlineDirtyNoteIds.clear();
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
        const [metadataRecords, derivedFolders] = await Promise.all([
          vaultAdapter.listNoteMetadata(null, notes),
          vaultAdapter.listFolders(notes),
        ]);
        const folders = mergeFoldersWithCustom(info.vaultId, derivedFolders);
        if (myEpoch !== vaultSwitchEpoch) return;

        syncManager.switchVault(info.vaultId);
        spaceManifestManager.switchVault(info.vaultId);
        // Issue 05 & 06 Fix: Bind sync store to this Vault ID & hydrate token from OS Keychain
        useFolderSyncStore.getState().setActiveVaultId(info.vaultId);
        applySecondaryVaultSyncGuard(info.vaultId, info.rootPath);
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
        void get().syncActiveManifests();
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
    const [metadataRecords, derivedFolders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, notes),
      vaultAdapter.listFolders(notes),
    ]);
    const folders = mergeFoldersWithCustom(info.vaultId, derivedFolders);
    if (myEpoch !== vaultSwitchEpoch) return;

    syncManager.switchVault(info.vaultId);
    spaceManifestManager.switchVault(info.vaultId);
    useFolderSyncStore.getState().setActiveVaultId(info.vaultId);
    applySecondaryVaultSyncGuard(info.vaultId, info.rootPath);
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
    void get().syncActiveManifests();
    if (first) get().selectNote(first.id);
  },

  refreshIndexState: async () => {
    const { vaultId, vaultPath, vaultReady, activeNoteId } = get();
    if (!vaultReady || !vaultId) return;
    const myEpoch = vaultSwitchEpoch;
    const { info, notes } = await vaultAdapter.openVault(vaultPath);
    if (myEpoch !== vaultSwitchEpoch || info.vaultId !== vaultId) return;
    const [metadataRecords, derivedFolders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, notes),
      vaultAdapter.listFolders(notes),
    ]);
    const folders = mergeFoldersWithCustom(info.vaultId, derivedFolders);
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

    const [metadataRecords, derivedFolders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);
    const folders = mergeFoldersWithCustom(vaultId, derivedFolders);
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

  createFolder: (folderName: string) => {
    const vaultId = get().vaultId;
    if (!vaultId) return null;
    const clean = normalizeFolderPath(folderName.replace(/[\\:*?"<>|]/g, '-'));
    if (!clean) return null;
    const existingCustom = loadCustomFolders(vaultId);
    if (!existingCustom.includes(clean)) {
      saveCustomFolders(vaultId, [...existingCustom, clean]);
    }
    const folders = mergeFoldersWithCustom(vaultId, get().folders);
    set({ folders, selectedFolder: clean });
    return clean;
  },

  moveNoteToFolder: async (noteId: string, targetFolderPath: string | null) => {
    const { notes, vaultId, activeNoteId } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target || !vaultId) return;

    const cleanTarget = normalizeFolderPath(targetFolderPath ?? '');
    const oldFolder = normalizeFolderPath(deriveFolderPath(target.filePath));
    if (oldFolder === cleanTarget) return;

    await flushPendingEditorSave();

    const syncStore = useFolderSyncStore.getState();
    const oldCfg = syncStore.getFolderConfig(oldFolder, vaultId);
    const newCfg = syncStore.getFolderConfig(cleanTarget, vaultId);
    const noteExcluded = syncStore.isNoteExcluded(target.id, vaultId);

    syncManager.disconnectNote(vaultId, target.id);

    const moved = await vaultAdapter.moveNote(target.filePath, cleanTarget || null, vaultId);
    const nextNotes = get().notes.map((n) => (n.id === moved.id ? moved : n));
    const [metadataRecords, derivedFolders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);
    const folders = mergeFoldersWithCustom(vaultId, derivedFolders);
    const active = nextNotes.find((n) => n.id === activeNoteId) ?? null;

    set({
      notes: nextNotes,
      metadataRecords,
      folders,
      lastSavedAt: moved.updatedAt,
      backlinks: active ? computeBacklinks(active, nextNotes) : get().backlinks,
    });

    if (!noteExcluded) {
      // If moved out of a synced space into a different space or excluded folder, tombstone old space
      if (
        oldCfg.syncMode !== 'local_only' &&
        oldCfg.spaceId &&
        oldCfg.role !== 'reader' &&
        (newCfg.syncMode === 'local_only' || newCfg.spaceId !== oldCfg.spaceId)
      ) {
        spaceManifestManager.getOrCreateSession(oldCfg.spaceId).markDeleted({
          id: target.id,
          filePath: target.filePath,
          folderPath: oldFolder,
          title: target.title,
        });
      }

      if (newCfg.syncMode !== 'local_only' && newCfg.spaceId && newCfg.role !== 'reader') {
        const movedMeta = metadataRecords.find((m) => m.noteId === moved.id) ?? null;
        spaceManifestManager
          .getOrCreateSession(newCfg.spaceId)
          .upsertEntry(buildManifestRecord(moved, movedMeta));
        manifestSyncedHashes.set(`${vaultId}:${moved.id}`, moved.contentHash);
        void get().syncActiveManifests();
      }
    }

    if (activeNoteId === moved.id) {
      get().selectNote(moved.id);
    }
  },

  setSelectedFolder: (folderPath: string | null) => set({ selectedFolder: folderPath }),

  deleteNote: async (noteId: string) => {
    const { notes, vaultId, activeNoteId } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target || !vaultId) return;
    await flushPendingEditorSave();

    const folderPath = deriveFolderPath(target.filePath);
    const syncStore = useFolderSyncStore.getState();
    const cfg = syncStore.getFolderConfig(folderPath, vaultId);
    const noteExcluded = syncStore.isNoteExcluded(target.id, vaultId);
    syncManager.disconnectNote(vaultId, target.id);

    if (!noteExcluded && cfg.syncMode !== 'local_only' && cfg.spaceId && cfg.role !== 'reader') {
      const manifestSession = spaceManifestManager.getOrCreateSession(cfg.spaceId);
      manifestSession.markDeleted({
        id: target.id,
        filePath: target.filePath,
        folderPath,
        title: target.title,
      });
      void get().syncActiveManifests();
    }

    useTrashAndHistoryStore.getState().moveToTrash(vaultId, target);
    await vaultAdapter.deleteNote(target.filePath, vaultId);
    const nextNotes = notes.filter((n) => n.id !== noteId);
    const [metadataRecords, derivedFolders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);
    const folders = mergeFoldersWithCustom(vaultId, derivedFolders);
    const nextActive =
      activeNoteId === noteId
        ? nextNotes[0] ?? null
        : nextNotes.find((n) => n.id === activeNoteId) ?? null;
    const currentSelectedFolder = get().selectedFolder;
    const nextSelectedFolder =
      currentSelectedFolder && !folders.includes(currentSelectedFolder)
        ? null
        : currentSelectedFolder;
    set({
      notes: nextNotes,
      metadataRecords,
      folders,
      selectedFolder: nextSelectedFolder,
      activeNoteId: nextActive?.id ?? null,
      backlinks: nextActive ? computeBacklinks(nextActive, nextNotes) : [],
    });
    if (nextActive && activeNoteId === noteId) {
      get().selectNote(nextActive.id);
    }
  },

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
    if (cfg.syncMode === 'local_only' || syncStore.isNoteExcluded(target.id, boundVaultId)) return;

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

      let latestSyncStore = useFolderSyncStore.getState();
      if (!latestSyncStore.authToken && latestSyncStore.userEmail) {
        await latestSyncStore.hydrateAuthToken();
        if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
        latestSyncStore = useFolderSyncStore.getState();
      }
      if (latestSyncStore.authToken && cfg.spaceId) {
        const folderId = cfg.folderId ?? (folderPath || 'root');
        await ensureRemoteFolderOnServer({
          serverUrl: latestSyncStore.serverUrl,
          spaceId: cfg.spaceId,
          folderPath: folderId,
          authToken: latestSyncStore.authToken,
        });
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
      const isTrustedManifestHash =
        manifestSyncedHashes.get(`${boundVaultId}:${latest.id}`) === latest.contentHash;

      // Preserve diverged pre-join local draft as conflict copy if server already had content
      if (
        !isTrustedManifestHash &&
        divergedLocal !== null &&
        divergedLocal.trim() !== remoteContent.trim()
      ) {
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
      if (session && !isTrustedManifestHash) {
        const extConflict = detectExternalDiskConflict({
          filePath: latest.filePath,
          diskHash: latest.contentHash,
          lastExportedHash: session.lastExportedHash,
          diskContent: latest.content,
        });
        if (extConflict && latest.content.trim() !== remoteContent.trim()) {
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

            if (diskDoc.content.trim() !== remoteContent.trim()) {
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
      manifestSyncedHashes.set(`${boundVaultId}:${currentDoc.id}`, currentDoc.contentHash);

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
    const [metadataRecords, derivedFolders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);
    const folders = boundVaultId
      ? mergeFoldersWithCustom(boundVaultId, derivedFolders)
      : derivedFolders;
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

    if (boundVaultId) {
      const noteFolder = deriveFolderPath(saved.filePath);
      const cfg = useFolderSyncStore.getState().getFolderConfig(noteFolder, boundVaultId);
      if (cfg.syncMode !== 'local_only' && cfg.spaceId && cfg.role !== 'reader') {
        const savedMeta = metadataRecords.find((m) => m.noteId === saved.id) ?? null;
        spaceManifestManager
          .getOrCreateSession(cfg.spaceId)
          .upsertEntry(buildManifestRecord(saved, savedMeta));
        void get().syncActiveManifests();
        get().selectNote(saved.id);
      }
    }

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
    const isSynced =
      cfg.syncMode !== 'local_only' && !syncStore.isNoteExcluded(current.id, boundVaultId);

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

        const isTrustedManifestHash =
          manifestSyncedHashes.get(`${boundVaultId}:${current.id}`) === current.contentHash;
        const conflict = isTrustedManifestHash
          ? null
          : detectExternalDiskConflict({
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
      if (isSynced) {
        manifestSyncedHashes.set(`${boundVaultId}:${saved.id}`, saved.contentHash);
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

      if (isSynced && cfg.spaceId && cfg.role !== 'reader') {
        const savedMeta = metadataRecords.find((m) => m.noteId === saved.id) ?? null;
        const manifestSession = spaceManifestManager.getOrCreateSession(cfg.spaceId);
        manifestSession.upsertEntry(buildManifestRecord(saved, savedMeta));
        if (manifestSession.isConnected) {
          offlineDirtyNoteIds.delete(`${boundVaultId}:${saved.id}`);
        } else {
          offlineDirtyNoteIds.add(`${boundVaultId}:${saved.id}`);
        }
      }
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
    const isSynced =
      cfg.syncMode !== 'local_only' && !syncStore.isNoteExcluded(target.id, boundVaultId);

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

      if (isSynced && cfg.spaceId && cfg.role !== 'reader') {
        const refreshedNote = get().notes.find((n) => n.id === updatedRecord.noteId);
        if (refreshedNote) {
          spaceManifestManager
            .getOrCreateSession(cfg.spaceId)
            .upsertEntry(buildManifestRecord(refreshedNote, updatedRecord));
        }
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

    const prevHashById = new Map(notes.map((n) => [n.id, n.contentHash]));
    const result = await vaultAdapter.renameNote(current.filePath, newTitle, vaultId);
    await get().refreshIndexState();
    set({
      activeNoteId: result.note.id,
      lastSavedAt: result.note.updatedAt,
    });

    const latestNotes = get().notes;
    const latestMeta = get().metadataRecords;
    const syncStore = useFolderSyncStore.getState();

    // Propagate the renamed note AND every other note whose [[wikilink]] was rewritten
    for (const doc of latestNotes) {
      const wasChanged =
        doc.id === result.note.id || prevHashById.get(doc.id) !== doc.contentHash;
      if (!wasChanged) continue;
      const folderPath = deriveFolderPath(doc.filePath);
      const cfg = syncStore.getFolderConfig(folderPath, vaultId);
      if (
        !syncStore.isNoteExcluded(doc.id, vaultId) &&
        cfg.syncMode !== 'local_only' &&
        cfg.spaceId &&
        cfg.role !== 'reader'
      ) {
        const meta = latestMeta.find((m) => m.noteId === doc.id) ?? null;
        spaceManifestManager
          .getOrCreateSession(cfg.spaceId)
          .upsertEntry(buildManifestRecord(doc, meta));
        manifestSyncedHashes.set(`${vaultId}:${doc.id}`, doc.contentHash);
      }
    }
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
    const { createNote } = get();
    const allTemplates = useTemplateStore.getState().getAllTemplates();
    const template = allTemplates.find((t) => t.id === templateId) ?? allTemplates[0];
    const title =
      customTitle?.trim() ||
      `${template.name} (${new Date().toISOString().slice(0, 10)})`;
    const rendered = renderTemplate(template.content, {
      title,
      author: useFolderSyncStore.getState().userName || '사용자',
    });
    return createNote(title, rendered);
  },

  setQuickOpenVisible: (visible: boolean) => set({ quickOpenVisible: visible }),

  toggleNoteExcluded: async (noteId, excluded, options) => {
    const { vaultId, notes, metadataRecords, activeNoteId } = get();
    if (!vaultId) return;
    const target = notes.find((n) => n.id === noteId);
    if (!target) return;
    await flushPendingEditorSave();

    const syncStore = useFolderSyncStore.getState();
    const folderPath = deriveFolderPath(target.filePath);
    const cfg = syncStore.getFolderConfig(folderPath, vaultId);

    if (excluded) {
      if (
        options?.removeCloudCopy &&
        cfg.syncMode !== 'local_only' &&
        cfg.spaceId &&
        cfg.role !== 'reader'
      ) {
        spaceManifestManager.getOrCreateSession(cfg.spaceId).markDeleted({
          id: target.id,
          filePath: target.filePath,
          folderPath,
          title: target.title,
        });
      }
      syncManager.disconnectNote(vaultId, target.id);
      manifestSyncedHashes.delete(`${vaultId}:${target.id}`);
      offlineDirtyNoteIds.delete(`${vaultId}:${target.id}`);
      syncStore.setNoteExcluded(target.id, true, vaultId);
      return;
    }

    syncStore.setNoteExcluded(target.id, false, vaultId);
    if (cfg.syncMode !== 'local_only' && cfg.spaceId && cfg.role !== 'reader') {
      const meta = metadataRecords.find((m) => m.noteId === target.id) ?? null;
      spaceManifestManager
        .getOrCreateSession(cfg.spaceId)
        .upsertEntry(buildManifestRecord(target, meta));
      await get().syncActiveManifests();
      if (activeNoteId === target.id) {
        get().selectNote(target.id);
      }
    }
  },

  toggleFolderExcluded: async (folderPath, excluded, options) => {
    const { vaultId, notes, activeNoteId } = get();
    if (!vaultId) return;
    await flushPendingEditorSave();

    const norm = normalizeFolderPath(folderPath);
    const affectedNotes = notes.filter((n) => noteInFolderScope(n.filePath, norm));
    const syncStore = useFolderSyncStore.getState();

    if (excluded) {
      if (options?.removeCloudCopies) {
        for (const note of affectedNotes) {
          const noteFolder = deriveFolderPath(note.filePath);
          const cfg = syncStore.getFolderConfig(noteFolder, vaultId);
          if (cfg.syncMode !== 'local_only' && cfg.spaceId && cfg.role !== 'reader') {
            spaceManifestManager.getOrCreateSession(cfg.spaceId).markDeleted({
              id: note.id,
              filePath: note.filePath,
              folderPath: noteFolder,
              title: note.title,
            });
          }
        }
      }

      for (const note of affectedNotes) {
        syncManager.disconnectNote(vaultId, note.id);
        manifestSyncedHashes.delete(`${vaultId}:${note.id}`);
      }

      syncStore.setFolderExcluded(norm, true, vaultId);
      await get().syncActiveManifests();
      return;
    }

    syncStore.setFolderExcluded(norm, false, vaultId);
    await get().syncActiveManifests();
    if (activeNoteId) {
      const active = get().notes.find((n) => n.id === activeNoteId);
      if (active && noteInFolderScope(active.filePath, norm)) {
        get().selectNote(activeNoteId);
      }
    }
  },

  toggleFolderTeamShare: async (folderPath, shared, options) => {
    const { vaultId, notes, activeNoteId } = get();
    if (!vaultId) return;
    await flushPendingEditorSave();

    const norm = normalizeFolderPath(folderPath);
    const affectedNotes = notes.filter(
      (n) => normalizeFolderPath(deriveFolderPath(n.filePath)) === norm
    );
    for (const note of affectedNotes) {
      syncManager.disconnectNote(vaultId, note.id);
    }

    const syncStore = useFolderSyncStore.getState();
    syncStore.shareFolderWithTeam(norm, shared, {
      vaultId,
      spaceId: options?.spaceId,
      role: options?.role,
    });

    const latestSync = useFolderSyncStore.getState();
    if (latestSync.personalSpaceId) {
      const nextCfg = latestSync.getFolderConfig(norm, vaultId);
      spaceManifestManager.getOrCreateSession(latestSync.personalSpaceId).upsertFolderPolicy({
        folderPath: norm,
        syncMode: shared ? 'cloud_shared' : 'cloud_private',
        spaceId: shared ? nextCfg.spaceId : latestSync.personalSpaceId,
        updatedAt: Date.now(),
      });
    }

    await get().syncActiveManifests();
    if (activeNoteId) {
      const active = get().notes.find((n) => n.id === activeNoteId);
      if (active && normalizeFolderPath(deriveFolderPath(active.filePath)) === norm) {
        get().selectNote(activeNoteId);
      }
    }
  },

  reconnectSyncNow: async () => {
    const syncStore = useFolderSyncStore.getState();
    if (!syncStore.userEmail) return;
    await syncStore.hydrateAuthToken();
    spaceManifestManager.reconnectAll();
    await get().syncActiveManifests();
    const activeId = get().activeNoteId;
    if (activeId) {
      get().selectNote(activeId);
    }
  },

  handleSyncLogout: async () => {
    await flushPendingEditorSave();
    await useFolderSyncStore.getState().logout();
  },

  syncActiveManifests: async () => {
    const boundVaultId = get().vaultId;
    if (!boundVaultId) return;
    const boundEpoch = vaultSwitchEpoch;
    let syncStore = useFolderSyncStore.getState();

    // Collect every folder path in this vault (including root '') and check which spaces are active
    const candidateFolders = new Set<string>(['', ...get().folders]);
    const prefix = `${boundVaultId}::`;
    for (const key of Object.keys(syncStore.folders)) {
      if (key.startsWith(prefix)) {
        candidateFolders.add(key.slice(prefix.length));
      }
    }

    const spaceToFolders = new Map<string, string[]>();
    for (const fp of candidateFolders) {
      const cfg = syncStore.getFolderConfig(fp, boundVaultId);
      if (cfg.syncMode !== 'local_only' && cfg.spaceId) {
        const list = spaceToFolders.get(cfg.spaceId) ?? [];
        list.push(fp);
        spaceToFolders.set(cfg.spaceId, list);
      }
    }

    const activeSpaces = new Set(spaceToFolders.keys());
    spaceManifestManager.disconnectUnusedSpaces(activeSpaces);
    if (activeSpaces.size === 0) return;

    if (!syncStore.authToken && syncStore.userEmail) {
      await syncStore.hydrateAuthToken();
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
      syncStore = useFolderSyncStore.getState();
    }
    if (!syncStore.authToken) return;

    for (const [spaceId, folderList] of spaceToFolders.entries()) {
      for (const fp of folderList) {
        void ensureRemoteFolderOnServer({
          serverUrl: syncStore.serverUrl,
          spaceId,
          folderPath: fp || 'root',
          authToken: syncStore.authToken,
        });
      }

      const manifestSession = spaceManifestManager.getOrCreateSession(spaceId);
      if (manifestSession.isInitialSynced) {
        if (spaceId === syncStore.personalSpaceId) {
          const policies = manifestSession.getAllPolicies();
          if (policies.length > 0) {
            useFolderSyncStore.getState().applyRemoteSharedPolicies(boundVaultId, policies);
          }
          const remoteTemplates = manifestSession.getAllTemplates();
          if (remoteTemplates.length > 0) {
            useTemplateStore.getState().reconcileRemoteTemplates(remoteTemplates);
          }
          useTemplateStore.getState().pushAllLocalTemplatesToSpace(spaceId);
        }
        void get().reconcileSpaceManifest({
          vaultId: boundVaultId,
          spaceId,
          entries: manifestSession.getAllEntries(),
          isInitial: true,
          boundEpoch,
        });
      }

      void manifestSession.connect({
        serverUrl: syncStore.serverUrl,
        authToken: syncStore.authToken,
        onStatusChange: (status) => {
          if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
          useFolderSyncStore.getState().setSyncStatus(status);
        },
        onRemotePolicies:
          spaceId === syncStore.personalSpaceId
            ? (policies) => {
                if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
                const changed = useFolderSyncStore
                  .getState()
                  .applyRemoteSharedPolicies(boundVaultId, policies);
                if (changed) {
                  void get().syncActiveManifests();
                }
              }
            : undefined,
        onRemoteTemplates:
          spaceId === syncStore.personalSpaceId
            ? (remoteTemplates) => {
                if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
                useTemplateStore.getState().reconcileRemoteTemplates(remoteTemplates);
                useTemplateStore.getState().pushAllLocalTemplatesToSpace(spaceId);
              }
            : undefined,
        onRemoteManifest: (entries, isInitial) => {
          if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
          void get().reconcileSpaceManifest({
            vaultId: boundVaultId,
            spaceId,
            entries,
            isInitial,
            boundEpoch,
          });
        },
      });
    }
  },

  reconcileSpaceManifest: async ({
    vaultId: boundVaultId,
    spaceId,
    entries,
    isInitial,
    boundEpoch = vaultSwitchEpoch,
  }) => {
    const run = async () => {
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
      const syncStore = useFolderSyncStore.getState();
      const isFolderMappedToSpace = (folderPath: string): boolean => {
        const cfg = syncStore.getFolderConfig(folderPath, boundVaultId);
        return cfg.syncMode !== 'local_only' && cfg.spaceId === spaceId;
      };

      const relevantRemote = entries.filter((e) => isFolderMappedToSpace(e.folderPath));
      let workingNotes = [...get().notes];
      let changed = false;

      // 1. Apply remote deletions, creations, renames, and updates
      for (const entry of relevantRemote) {
        if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;
        if (syncStore.isNoteExcluded(entry.id, boundVaultId)) {
          continue;
        }
        const local = workingNotes.find(
          (n) => n.id === entry.id || n.filePath === entry.filePath
        );

        if (entry.deletedAt !== null) {
          if (local) {
            const noteKey = `${boundVaultId}:${local.id}`;
            const lastSyncedHash = manifestSyncedHashes.get(noteKey);
            const localModifiedOffline =
              offlineDirtyNoteIds.has(noteKey) ||
              (lastSyncedHash !== undefined && lastSyncedHash !== local.contentHash);
            if (localModifiedOffline && local.updatedAt > entry.deletedAt) {
              // Local offline edit is newer than remote deletion: keep local note and republish
              const cfg = syncStore.getFolderConfig(entry.folderPath, boundVaultId);
              const session = spaceManifestManager.getSession(spaceId);
              if (session && cfg.role !== 'reader') {
                const meta =
                  get().metadataRecords.find((m) => m.noteId === local.id) ?? null;
                session.upsertEntry(buildManifestRecord(local, meta));
                manifestSyncedHashes.set(noteKey, local.contentHash);
                if (session.isConnected) offlineDirtyNoteIds.delete(noteKey);
              }
              continue;
            }

            const trashStore = useTrashAndHistoryStore.getState();
            const alreadyTrashed = trashStore
              .getVaultTrash(boundVaultId)
              .some((t) => t.originalNoteId === local.id);
            if (!alreadyTrashed) {
              trashStore.moveToTrash(boundVaultId, local);
            }
            syncManager.disconnectNote(boundVaultId, local.id);
            manifestSyncedHashes.delete(noteKey);
            offlineDirtyNoteIds.delete(noteKey);
            await vaultAdapter.deleteNote(local.filePath, boundVaultId);
            workingNotes = workingNotes.filter((n) => n.id !== local.id);
            changed = true;
          }
          continue;
        }

        const localMeta = local
          ? get().metadataRecords.find((m) => m.noteId === local.id)
          : undefined;
        const metaDiffers =
          !localMeta ||
          localMeta.status !== entry.status ||
          (localMeta.dueDate ?? null) !== (entry.dueDate ?? null) ||
          (localMeta.assignee ?? null) !== (entry.assignee ?? null) ||
          JSON.stringify(localMeta.tags) !== JSON.stringify(entry.tags);

        const docDiffers =
          !local ||
          local.id !== entry.id ||
          local.filePath !== entry.filePath ||
          local.title !== entry.title ||
          local.content.trim() !== entry.content.trim() ||
          metaDiffers;

        if (!docDiffers) {
          if (local) {
            manifestSyncedHashes.set(`${boundVaultId}:${local.id}`, local.contentHash);
            if (local.updatedAt !== entry.updatedAt) {
              const syncedTimestampDoc = await vaultAdapter.upsertSyncedNote(
                {
                  id: local.id,
                  filePath: local.filePath,
                  title: local.title,
                  content: local.content,
                  status: localMeta?.status ?? entry.status,
                  dueDate: localMeta?.dueDate ?? entry.dueDate,
                  assignee: localMeta?.assignee ?? entry.assignee,
                  tags: localMeta?.tags ?? entry.tags,
                  updatedAt: entry.updatedAt,
                },
                boundVaultId
              );
              manifestSyncedHashes.set(
                `${boundVaultId}:${syncedTimestampDoc.id}`,
                syncedTimestampDoc.contentHash
              );
              const idx = workingNotes.findIndex((n) => n.id === local.id);
              if (idx >= 0) workingNotes[idx] = syncedTimestampDoc;
              changed = true;
            }
          }
          continue;
        }

        // Skip clobbering active note mid-save; live updates when idle are still applied immediately
        if (local && local.id === get().activeNoteId && get().isSaving) {
          continue;
        }

        // Offline edit protection: never silently clobber a newer local offline edit with
        // an older manifest entry; if both diverged and remote is newer, preserve a conflict copy.
        if (local) {
          const noteKey = `${boundVaultId}:${local.id}`;
          const lastSyncedHash = manifestSyncedHashes.get(noteKey);
          const localModifiedOffline =
            offlineDirtyNoteIds.has(noteKey) ||
            (lastSyncedHash !== undefined && lastSyncedHash !== local.contentHash);
          if (localModifiedOffline) {
            if (local.updatedAt > entry.updatedAt) {
              const cfg = syncStore.getFolderConfig(entry.folderPath, boundVaultId);
              const session = spaceManifestManager.getSession(spaceId);
              if (session && cfg.role !== 'reader') {
                session.upsertEntry(buildManifestRecord(local, localMeta ?? null));
                manifestSyncedHashes.set(noteKey, local.contentHash);
                if (session.isConnected) offlineDirtyNoteIds.delete(noteKey);
              }
              continue;
            }
            if (local.content.trim() !== entry.content.trim()) {
              const conflictDoc = await vaultAdapter.createNote({
                vaultId: boundVaultId,
                folderPath: entry.folderPath || null,
                title: `${local.title} (충돌 사본)`,
                content: local.content,
              });
              syncStore.addConflict({
                noteId: local.id,
                filePath: local.filePath,
                conflictFilePath: conflictDoc.filePath,
                diskContent: local.content,
                detectedAt: Date.now(),
              });
              workingNotes = [conflictDoc, ...workingNotes];
              changed = true;
            }
            offlineDirtyNoteIds.delete(noteKey);
          }
        }

        const upserted = await vaultAdapter.upsertSyncedNote(
          {
            id: entry.id,
            filePath: entry.filePath,
            title: entry.title,
            content: entry.content,
            status: entry.status,
            dueDate: entry.dueDate,
            assignee: entry.assignee,
            tags: entry.tags,
            updatedAt: entry.updatedAt,
          },
          boundVaultId
        );
        manifestSyncedHashes.set(`${boundVaultId}:${upserted.id}`, upserted.contentHash);

        const activeSession = syncManager.getSession(boundVaultId, upserted.id);
        if (activeSession && !activeSession.isDisposed) {
          activeSession.setLastExportedHash(upserted.contentHash);
        }

        const existingIdx = workingNotes.findIndex(
          (n) => n.id === upserted.id || (local && n.id === local.id)
        );
        if (existingIdx >= 0) {
          workingNotes[existingIdx] = upserted;
        } else {
          workingNotes = [upserted, ...workingNotes];
        }
        changed = true;
      }

      // 2. On initial sync (or newly enabled folder), publish any local notes in mapped folders
      //    that do NOT exist in the remote manifest yet (neither active nor tombstoned).
      if (isInitial) {
        const session = spaceManifestManager.getSession(spaceId);
        if (session) {
          const remoteKnownIds = new Set(relevantRemote.map((r) => r.id));
          const remoteKnownPaths = new Set(relevantRemote.map((r) => r.filePath));
          for (const localNote of workingNotes) {
            if (syncStore.isNoteExcluded(localNote.id, boundVaultId)) continue;
            const fp = deriveFolderPath(localNote.filePath);
            if (!isFolderMappedToSpace(fp)) continue;
            const cfg = syncStore.getFolderConfig(fp, boundVaultId);
            if (cfg.role === 'reader') continue;
            if (!remoteKnownIds.has(localNote.id) && !remoteKnownPaths.has(localNote.filePath)) {
              const meta =
                get().metadataRecords.find((m) => m.noteId === localNote.id) ?? null;
              session.upsertEntry(buildManifestRecord(localNote, meta));
              manifestSyncedHashes.set(
                `${boundVaultId}:${localNote.id}`,
                localNote.contentHash
              );
            }
          }
        }
      }

      if (!changed) return;
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      const [metadataRecords, derivedFolders] = await Promise.all([
        vaultAdapter.listNoteMetadata(null, workingNotes),
        vaultAdapter.listFolders(workingNotes),
      ]);
      const folders = mergeFoldersWithCustom(boundVaultId, derivedFolders);
      if (boundEpoch !== vaultSwitchEpoch || get().vaultId !== boundVaultId) return;

      const prevActiveId = get().activeNoteId;
      const nextActive =
        (prevActiveId ? workingNotes.find((n) => n.id === prevActiveId) : null) ??
        workingNotes[0] ??
        null;
      const currentSelectedFolder = get().selectedFolder;
      const nextSelectedFolder =
        currentSelectedFolder && !folders.includes(currentSelectedFolder)
          ? null
          : currentSelectedFolder;

      set({
        notes: workingNotes,
        metadataRecords,
        folders,
        selectedFolder: nextSelectedFolder,
        activeNoteId: nextActive?.id ?? null,
        backlinks: nextActive ? computeBacklinks(nextActive, workingNotes) : [],
      });

      if (nextActive && nextActive.id !== prevActiveId) {
        get().selectNote(nextActive.id);
      }
    };

    manifestReconcileChain = manifestReconcileChain.then(run, run);
    await manifestReconcileChain;
  },
}));
