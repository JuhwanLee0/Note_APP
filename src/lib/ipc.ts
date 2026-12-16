import { invoke } from '@tauri-apps/api/core';
import type {
  AttachmentRecord,
  BacklinkItem,
  NoteDocument,
  NoteMeta,
  NoteMetadataRecord,
  RenameNoteResult,
  SaveAttachmentPayload,
  SaveNotePayload,
  SaveNoteResult,
  SearchResult,
  UpdateNoteMetadataPayload,
  VaultInfo,
} from '../types';

export const ipc = {
  openVault: (rootPath: string) =>
    invoke<VaultInfo>('open_vault', { rootPath }),

  listNotes: () => invoke<NoteMeta[]>('list_notes'),

  readNote: (filePath: string) =>
    invoke<NoteDocument>('read_note', { filePath }),

  saveNote: (payload: SaveNotePayload) =>
    invoke<SaveNoteResult>('save_note', { payload }),

  searchNotes: (query: string) =>
    invoke<SearchResult[]>('search_notes', { query }),

  getBacklinks: (noteId: string) =>
    invoke<BacklinkItem[]>('get_backlinks', { noteId }),

  listNoteMetadata: (folderPath?: string | null) =>
    invoke<NoteMetadataRecord[]>('list_note_metadata', {
      folderPath: folderPath ?? null,
    }),

  listFolders: () => invoke<string[]>('list_folders'),

  updateNoteMetadata: (payload: UpdateNoteMetadataPayload) =>
    invoke<NoteMetadataRecord>('update_note_metadata', { payload }),

  saveAttachment: (payload: SaveAttachmentPayload) =>
    invoke<AttachmentRecord>('save_attachment', { payload }),

  listAttachments: (folderPath?: string | null) =>
    invoke<AttachmentRecord[]>('list_attachments', {
      folderPath: folderPath ?? null,
    }),

  renameNote: (oldFilePath: string, newTitle: string) =>
    invoke<RenameNoteResult>('rename_note', { oldFilePath, newTitle }),

  fetchUrlHtml: (url: string) =>
    invoke<string>('fetch_url_html', { url }),
};
