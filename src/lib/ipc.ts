import { invoke } from '@tauri-apps/api/core';
import type {
  BacklinkItem,
  NoteDocument,
  NoteMeta,
  SaveNotePayload,
  SaveNoteResult,
  SearchResult,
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
};
