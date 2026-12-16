import { create } from 'zustand';
import type { FolderSyncConfig, FolderSyncMode } from '../../types';

const SYNC_CONFIG_KEY = 'linknote_folder_sync_v1';

export type SyncStatus = 'offline' | 'connecting' | 'synced' | 'conflict';

export interface SyncConflictRecord {
  noteId: string;
  filePath: string;
  conflictFilePath: string;
  diskContent: string;
  detectedAt: number;
}

interface PersistedSyncState {
  serverUrl: string;
  authToken: string;
  defaultSpaceId: string;
  userName: string;
  folders: Record<string, FolderSyncConfig>;
}

const DEFAULT_PERSISTED: PersistedSyncState = {
  serverUrl: 'http://127.0.0.1:8787',
  authToken: '',
  defaultSpaceId: 'mission-space',
  userName: '선교회 멤버',
  folders: {},
};

function loadPersisted(): PersistedSyncState {
  if (typeof localStorage === 'undefined') return DEFAULT_PERSISTED;
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return DEFAULT_PERSISTED;
    return { ...DEFAULT_PERSISTED, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PERSISTED;
  }
}

function savePersisted(state: PersistedSyncState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

interface FolderSyncStore extends PersistedSyncState {
  syncStatus: SyncStatus;
  conflicts: SyncConflictRecord[];
  activeSyncFolderModal: string | null;

  getFolderConfig: (folderPath: string) => FolderSyncConfig;
  isFolderSynced: (folderPath: string) => boolean;
  setFolderSyncMode: (
    folderPath: string,
    syncMode: FolderSyncMode,
    options?: { spaceId?: string | null; role?: 'reader' | 'editor' | 'admin' }
  ) => void;
  setConnectionSettings: (patch: {
    serverUrl?: string;
    authToken?: string;
    defaultSpaceId?: string;
    userName?: string;
  }) => void;
  setSyncStatus: (status: SyncStatus) => void;
  addConflict: (conflict: SyncConflictRecord) => void;
  resolveConflict: (conflictFilePath: string) => void;
  openSyncModal: (folderPath: string | null) => void;
}

export const useFolderSyncStore = create<FolderSyncStore>((set, get) => {
  const initial = loadPersisted();

  const persistFrom = (next: Partial<PersistedSyncState>) => {
    const cur = get();
    savePersisted({
      serverUrl: next.serverUrl ?? cur.serverUrl,
      authToken: next.authToken ?? cur.authToken,
      defaultSpaceId: next.defaultSpaceId ?? cur.defaultSpaceId,
      userName: next.userName ?? cur.userName,
      folders: next.folders ?? cur.folders,
    });
  };

  return {
    ...initial,
    syncStatus: 'offline',
    conflicts: [],
    activeSyncFolderModal: null,

    getFolderConfig: (folderPath: string) => {
      const existing = get().folders[folderPath];
      if (existing) return existing;
      return {
        folderPath,
        syncMode: 'local_only',
        spaceId: null,
        folderId: folderPath || 'root',
        role: 'editor',
        updatedAt: 0,
      };
    },

    isFolderSynced: (folderPath: string) => {
      return get().getFolderConfig(folderPath).syncMode !== 'local_only';
    },

    setFolderSyncMode: (folderPath, syncMode, options) => {
      const prev = get().getFolderConfig(folderPath);
      const spaceId =
        syncMode === 'local_only'
          ? null
          : options?.spaceId ?? prev.spaceId ?? get().defaultSpaceId;
      const nextConfig: FolderSyncConfig = {
        folderPath,
        syncMode,
        spaceId,
        folderId: prev.folderId ?? (folderPath || 'root'),
        role: options?.role ?? prev.role ?? 'editor',
        updatedAt: Date.now(),
      };
      const folders = { ...get().folders, [folderPath]: nextConfig };
      persistFrom({ folders });
      set({ folders });
    },

    setConnectionSettings: (patch) => {
      persistFrom(patch);
      set(patch);
    },

    setSyncStatus: (syncStatus) => set({ syncStatus }),

    addConflict: (conflict) =>
      set((s) => ({
        syncStatus: 'conflict',
        conflicts: [
          conflict,
          ...s.conflicts.filter((c) => c.conflictFilePath !== conflict.conflictFilePath),
        ],
      })),

    resolveConflict: (conflictFilePath) =>
      set((s) => {
        const remaining = s.conflicts.filter(
          (c) => c.conflictFilePath !== conflictFilePath
        );
        return {
          conflicts: remaining,
          syncStatus: remaining.length > 0 ? 'conflict' : 'synced',
        };
      }),

    openSyncModal: (activeSyncFolderModal) => set({ activeSyncFolderModal }),
  };
});
