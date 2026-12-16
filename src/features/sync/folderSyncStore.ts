import { create } from 'zustand';
import { vaultAdapter } from '../../lib/vaultAdapter';
import type { FolderSyncConfig, FolderSyncMode } from '../../types';

const LEGACY_SYNC_CONFIG_KEY = 'linknote_folder_sync_v1';
const SYNC_CONFIG_KEY = 'linknote_folder_sync_v2';
const KEYCHAIN_ACCOUNT_PREFIX = 'sync-token:';

export type SyncStatus = 'offline' | 'connecting' | 'synced' | 'conflict';

export interface SyncConflictRecord {
  noteId: string;
  filePath: string;
  conflictFilePath: string;
  diskContent: string;
  detectedAt: number;
}

/**
 * Issue 05 & 06 Fix:
 * - Folder sync configs are strictly scoped by composite key `${vaultId}::${folderPath}`
 *   so folders with identical names across different Vaults never inherit sync settings.
 * - `authToken` is NEVER stored in localStorage. Long-lived Bearer tokens are stored
 *   exclusively in the OS secure credential store (Keychain / Credential Manager) and
 *   kept in memory only during the session.
 */
interface PersistedSyncState {
  serverUrl: string;
  defaultSpaceId: string;
  userName: string;
  /** Composite key: `${vaultId}::${relativeFolderPath}` */
  folders: Record<string, FolderSyncConfig>;
}

const DEFAULT_PERSISTED: PersistedSyncState = {
  serverUrl: 'http://127.0.0.1:8787',
  defaultSpaceId: 'mission-space',
  userName: '선교회 멤버',
  folders: {},
};

export function folderSyncStorageKey(vaultId: string, folderPath: string): string {
  const normalizedFolder = folderPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return `${vaultId}::${normalizedFolder}`;
}

function keychainAccountFor(serverUrl: string): string {
  const normalized = serverUrl.trim().replace(/\/+$/, '').toLowerCase() || 'default';
  return `${KEYCHAIN_ACCOUNT_PREFIX}${normalized}`;
}

function scrubLegacyPlaintextToken(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const legacyRaw = localStorage.getItem(LEGACY_SYNC_CONFIG_KEY);
    if (!legacyRaw) return;
    // Remove legacy v1 storage completely so neither plaintext authToken nor
    // unscoped folder sync rules leak into new Vaults.
    localStorage.removeItem(LEGACY_SYNC_CONFIG_KEY);
  } catch {
    // ignore storage errors
  }
}

function loadPersisted(): PersistedSyncState {
  scrubLegacyPlaintextToken();
  if (typeof localStorage === 'undefined') return { ...DEFAULT_PERSISTED, folders: {} };
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_PERSISTED, folders: {} };
    const parsed = JSON.parse(raw) as Partial<PersistedSyncState> & { authToken?: unknown };
    // Never hydrate any plaintext authToken from localStorage even if tampered
    return {
      serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : DEFAULT_PERSISTED.serverUrl,
      defaultSpaceId:
        typeof parsed.defaultSpaceId === 'string'
          ? parsed.defaultSpaceId
          : DEFAULT_PERSISTED.defaultSpaceId,
      userName: typeof parsed.userName === 'string' ? parsed.userName : DEFAULT_PERSISTED.userName,
      folders:
        parsed.folders && typeof parsed.folders === 'object' ? { ...parsed.folders } : {},
    };
  } catch {
    return { ...DEFAULT_PERSISTED, folders: {} };
  }
}

function savePersisted(state: PersistedSyncState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Explicitly whitelist non-secret fields; NEVER write authToken to localStorage.
    const sanitized: PersistedSyncState = {
      serverUrl: state.serverUrl,
      defaultSpaceId: state.defaultSpaceId,
      userName: state.userName,
      folders: state.folders,
    };
    localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore storage quota errors
  }
}

function defaultLocalOnlyConfig(folderPath: string): FolderSyncConfig {
  return {
    folderPath,
    syncMode: 'local_only',
    spaceId: null,
    folderId: folderPath || 'root',
    role: 'editor',
    updatedAt: 0,
  };
}

interface FolderSyncStore extends PersistedSyncState {
  activeVaultId: string | null;
  /** In-memory only (hydrated from OS Keychain in Tauri, never written to localStorage). */
  authToken: string;
  syncStatus: SyncStatus;
  conflicts: SyncConflictRecord[];
  activeSyncFolderModal: string | null;

  setActiveVaultId: (vaultId: string | null) => void;
  hydrateAuthToken: (serverUrl?: string) => Promise<void>;
  setAuthToken: (token: string) => Promise<void>;
  getFolderConfig: (folderPath: string, vaultId?: string | null) => FolderSyncConfig;
  isFolderSynced: (folderPath: string, vaultId?: string | null) => boolean;
  setFolderSyncMode: (
    folderPath: string,
    syncMode: FolderSyncMode,
    options?: {
      vaultId?: string | null;
      spaceId?: string | null;
      role?: 'reader' | 'editor' | 'admin';
    }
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
      defaultSpaceId: next.defaultSpaceId ?? cur.defaultSpaceId,
      userName: next.userName ?? cur.userName,
      folders: next.folders ?? cur.folders,
    });
  };

  return {
    ...initial,
    activeVaultId: null,
    authToken: '',
    syncStatus: 'offline',
    conflicts: [],
    activeSyncFolderModal: null,

    setActiveVaultId: (activeVaultId) => set({ activeVaultId }),

    hydrateAuthToken: async (serverUrlOverride) => {
      const targetUrl = serverUrlOverride ?? get().serverUrl;
      try {
        const stored = await vaultAdapter.loadAuthToken(keychainAccountFor(targetUrl));
        set({ authToken: stored ?? '' });
      } catch {
        // Keep current in-memory token if keychain is unavailable
      }
    },

    setAuthToken: async (token: string) => {
      const trimmed = token.trim();
      set({ authToken: trimmed });
      const account = keychainAccountFor(get().serverUrl);
      try {
        if (trimmed) {
          await vaultAdapter.storeAuthToken(account, trimmed);
        } else {
          await vaultAdapter.deleteAuthToken(account);
        }
      } catch {
        // Avoid logging credentials on error
      }
    },

    getFolderConfig: (folderPath: string, vaultIdOverride?: string | null) => {
      const vaultId = vaultIdOverride !== undefined ? vaultIdOverride : get().activeVaultId;
      if (!vaultId) {
        return defaultLocalOnlyConfig(folderPath);
      }
      const key = folderSyncStorageKey(vaultId, folderPath);
      const existing = get().folders[key];
      if (existing) return existing;
      return defaultLocalOnlyConfig(folderPath);
    },

    isFolderSynced: (folderPath: string, vaultIdOverride?: string | null) => {
      return get().getFolderConfig(folderPath, vaultIdOverride).syncMode !== 'local_only';
    },

    setFolderSyncMode: (folderPath, syncMode, options) => {
      const vaultId = options?.vaultId !== undefined ? options.vaultId : get().activeVaultId;
      if (!vaultId) return;

      const prev = get().getFolderConfig(folderPath, vaultId);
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
      const key = folderSyncStorageKey(vaultId, folderPath);
      const folders = { ...get().folders, [key]: nextConfig };
      persistFrom({ folders });
      set({ folders });
    },

    setConnectionSettings: (patch) => {
      const { authToken, ...nonSecretPatch } = patch;
      if (Object.keys(nonSecretPatch).length > 0) {
        persistFrom(nonSecretPatch);
        set(nonSecretPatch);
        if (nonSecretPatch.serverUrl !== undefined && authToken === undefined) {
          void get().hydrateAuthToken(nonSecretPatch.serverUrl);
        }
      }
      if (authToken !== undefined) {
        void get().setAuthToken(authToken);
      }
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
