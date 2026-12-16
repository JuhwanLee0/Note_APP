import { create } from 'zustand';
import {
  applyFrontmatterProps,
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
} from '../features/sync/yjsBridge';
import { DEFAULT_TEMPLATES } from '../features/templates/defaultTemplates';
import { renderTemplate, type NoteTemplate } from '../features/templates/templateEngine';
import {
  SaveConflictError,
  getSavedVaultPath,
  vaultAdapter,
} from '../lib/vaultAdapter';
import type { NoteDocument, UpdateNoteMetadataPayload } from '../types';

interface NoteState {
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
    patch: Omit<UpdateNoteMetadataPayload, 'filePath' | 'expectedHash'>
  ) => Promise<void>;
  renameActiveNote: (newTitle: string) => Promise<number>;
  openOrCreateWikiLink: (targetText: string) => Promise<NoteDocument>;
  linkMentionInNote: (sourceNoteId: string, matchedText: string, targetTitle: string) => Promise<void>;
  applyTemplateToNewNote: (templateId: string, customTitle?: string) => Promise<NoteDocument>;
  setQuickOpenVisible: (visible: boolean) => void;
}

export const useNoteStore = create<NoteState>((set, get) => ({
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
    if (vaultAdapter.isTauri()) {
      const targetPath = rootPath ?? getSavedVaultPath();
      if (!targetPath) {
        set({
          vaultPath: 'Vault 폴더를 선택하세요',
          vaultReady: false,
          notes: [],
          metadataRecords: [],
          folders: [],
          activeNoteId: null,
        });
        return;
      }
      try {
        const { info, notes } = await vaultAdapter.openVault(targetPath);
        const [metadataRecords, folders] = await Promise.all([
          vaultAdapter.listNoteMetadata(null, notes),
          vaultAdapter.listFolders(notes),
        ]);
        const first = notes[0] ?? null;
        set({
          vaultPath: info.rootPath,
          vaultReady: true,
          notes,
          metadataRecords,
          folders,
          activeNoteId: first?.id ?? null,
          backlinks: first ? computeBacklinks(first, notes) : [],
          conflictMessage: null,
        });
      } catch {
        set({
          vaultPath: 'Vault 폴더를 선택하세요',
          vaultReady: false,
          notes: [],
          metadataRecords: [],
          folders: [],
          activeNoteId: null,
        });
      }
      return;
    }

    const { info, notes } = await vaultAdapter.openVault(
      rootPath ?? '~/Documents/LinkNote-Demo'
    );
    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, notes),
      vaultAdapter.listFolders(notes),
    ]);
    const first = notes[0] ?? null;
    const backlinks = first ? computeBacklinks(first, notes) : [];
    set({
      vaultPath: info.rootPath,
      vaultReady: true,
      notes,
      metadataRecords,
      folders,
      activeNoteId: first?.id ?? null,
      backlinks,
    });
  },

  refreshIndexState: async () => {
    const { vaultPath, vaultReady, activeNoteId } = get();
    if (!vaultReady) return;
    const { notes } = await vaultAdapter.openVault(vaultPath);
    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, notes),
      vaultAdapter.listFolders(notes),
    ]);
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
    const { notes } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target) return;
    set({
      activeNoteId: target.id,
      backlinks: computeBacklinks(target, notes),
      conflictMessage: null,
    });

    // If the note belongs to a synced folder and credentials are set, attach real-time Yjs WS
    const folderPath = deriveFolderPath(target.filePath);
    const syncStore = useFolderSyncStore.getState();
    const cfg = syncStore.getFolderConfig(folderPath);
    if (cfg.syncMode !== 'local_only') {
      const session = syncManager.getOrCreateSession(target.id, target.content);
      session.lastExportedHash = session.lastExportedHash ?? target.contentHash;
      if (syncStore.authToken && cfg.spaceId) {
        session.connectWebSocket({
          serverUrl: syncStore.serverUrl,
          spaceId: cfg.spaceId,
          folderId: cfg.folderId ?? (folderPath || 'root'),
          token: syncStore.authToken,
          onStatusChange: (status) => syncStore.setSyncStatus(status),
          onRemoteChange: (remoteContent) => {
            if (!remoteContent || remoteContent === target.content) return;
            void vaultAdapter
              .saveNote(target.filePath, target.title, remoteContent, target.id)
              .then((saved) => {
                session.lastExportedHash = saved.contentHash;
                set((state) => ({
                  notes: state.notes.map((n) => (n.id === saved.id ? saved : n)),
                  lastSavedAt: saved.updatedAt,
                }));
              });
          },
        });
      }
    }
  },

  createNote: async (
    title = '제목 없는 노트',
    initialContent?: string,
    folderPath?: string | null
  ) => {
    const cleanTitle = title.trim() || '제목 없는 노트';
    const content = initialContent ?? `# ${cleanTitle}\n\n`;
    const safeName = `${cleanTitle.replace(/[\\/:*?"<>|]/g, '-')}.md`;
    const folder = folderPath ?? get().selectedFolder;
    const filePath = folder ? `${folder}/${safeName}` : safeName;
    const saved = await vaultAdapter.saveNote(filePath, cleanTitle, content);

    const nextNotes = [saved, ...get().notes];
    const [metadataRecords, folders] = await Promise.all([
      vaultAdapter.listNoteMetadata(null, nextNotes),
      vaultAdapter.listFolders(nextNotes),
    ]);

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
    const { notes, activeNoteId } = get();
    const current = notes.find((n) => n.id === activeNoteId);
    if (!current) return;

    const nextTitle = title ?? current.title;
    const folderPath = deriveFolderPath(current.filePath);
    const syncStore = useFolderSyncStore.getState();
    const isSynced = syncStore.isFolderSynced(folderPath);

    set({ isSaving: true });
    try {
      let contentToWrite = content;
      if (isSynced) {
        // Invariant #1 (SSOT): mutate Y.Doc first, check external disk divergence
        const session = syncManager.getOrCreateSession(current.id, current.content);
        const conflict = detectExternalDiskConflict({
          filePath: current.filePath,
          diskHash: current.contentHash,
          lastExportedHash: session.lastExportedHash,
          diskContent: current.content,
        });
        if (conflict) {
          await vaultAdapter.saveNote(
            conflict.conflictFilePath,
            `${current.title} (충돌 사본)`,
            conflict.diskContent
          );
          syncStore.addConflict({
            noteId: current.id,
            filePath: current.filePath,
            conflictFilePath: conflict.conflictFilePath,
            diskContent: conflict.diskContent,
            detectedAt: Date.now(),
          });
        }
        session.applyLocalContent(content);
        if (title !== undefined) session.applyLocalMetadata({ title });
        contentToWrite = session.getContent();
      }

      const saved = await vaultAdapter.saveNote(
        current.filePath,
        nextTitle,
        contentToWrite,
        current.id,
        current.contentHash
      );
      if (isSynced) {
        const session = syncManager.getOrCreateSession(current.id);
        session.lastExportedHash = saved.contentHash;
      }

      const updatedNotes = get().notes.map((n) => (n.id === saved.id ? saved : n));
      const metadataRecords = await vaultAdapter.listNoteMetadata(null, updatedNotes);

      set({
        notes: updatedNotes,
        metadataRecords,
        isSaving: false,
        lastSavedAt: saved.updatedAt,
        conflictMessage: null,
        backlinks: computeBacklinks(saved, updatedNotes),
      });
    } catch (err) {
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
    const { notes } = get();
    const target = notes.find((n) => n.id === noteId);
    if (!target) return;

    const folderPath = deriveFolderPath(target.filePath);
    const syncStore = useFolderSyncStore.getState();
    const isSynced = syncStore.isFolderSynced(folderPath);
    if (isSynced) {
      const session = syncManager.getOrCreateSession(target.id, target.content);
      session.applyLocalMetadata(patch);
    }

    try {
      const updatedRecord = await vaultAdapter.updateNoteMetadata({
        filePath: target.filePath,
        ...patch,
        expectedHash: target.contentHash,
      });

      const nextContent = applyFrontmatterProps(target.content, {
        title: patch.title,
        status: patch.status,
        dueDate: patch.dueDate,
        assignee: patch.assignee,
        tags: patch.tags,
      });

      const updatedNotes = get().notes.map((n) =>
        n.id === noteId
          ? {
              ...n,
              title: updatedRecord.title,
              content: nextContent,
              updatedAt: updatedRecord.updatedAt,
            }
          : n
      );
      const metadataRecords = await vaultAdapter.listNoteMetadata(null, updatedNotes);
      set({
        notes: updatedNotes,
        metadataRecords,
        lastSavedAt: updatedRecord.updatedAt,
      });
    } catch (err) {
      set({
        conflictMessage: err instanceof Error ? err.message : '메타데이터 저장 실패',
      });
    }
  },

  renameActiveNote: async (newTitle: string) => {
    const { notes, activeNoteId } = get();
    const current = notes.find((n) => n.id === activeNoteId);
    if (!current) return 0;

    const result = await vaultAdapter.renameNote(current.filePath, newTitle);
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
    const { notes, activeNoteId } = get();
    const source = notes.find((n) => n.id === sourceNoteId);
    if (!source) return;

    const idx = source.content.normalize('NFC').indexOf(matchedText.normalize('NFC'));
    if (idx === -1) return;

    const updatedContent =
      source.content.slice(0, idx) +
      `[[${targetTitle}]]` +
      source.content.slice(idx + matchedText.length);

    const saved = await vaultAdapter.saveNote(
      source.filePath,
      source.title,
      updatedContent,
      source.id,
      source.contentHash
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
    const title = customTitle?.trim() || `${template.name} (${new Date().toISOString().slice(0, 10)})`;
    const rendered = renderTemplate(template.content, {
      title,
      author: '선교회 멤버',
    });
    return createNote(title, rendered);
  },

  setQuickOpenVisible: (visible: boolean) => set({ quickOpenVisible: visible }),
}));
