import { create } from 'zustand';
import {
  computeBacklinks,
  resolveNoteByTarget,
  type BacklinkWithContext,
} from '../features/links/wikiLinkParser';
import { DEFAULT_TEMPLATES } from '../features/templates/defaultTemplates';
import { renderTemplate, type NoteTemplate } from '../features/templates/templateEngine';
import {
  SaveConflictError,
  getSavedVaultPath,
  vaultAdapter,
} from '../lib/vaultAdapter';
import type { NoteDocument } from '../types';

interface NoteState {
  vaultPath: string;
  vaultReady: boolean;
  notes: NoteDocument[];
  activeNoteId: string | null;
  templates: NoteTemplate[];
  backlinks: BacklinkWithContext[];
  isSaving: boolean;
  lastSavedAt: number | null;
  conflictMessage: string | null;
  quickOpenVisible: boolean;

  initVault: (rootPath?: string) => Promise<void>;
  chooseVaultFolder: () => Promise<void>;
  clearConflict: () => void;
  selectNote: (noteId: string) => void;
  createNote: (title?: string, initialContent?: string) => Promise<NoteDocument>;
  updateActiveContent: (content: string, title?: string) => Promise<void>;
  openOrCreateWikiLink: (targetText: string) => Promise<NoteDocument>;
  linkMentionInNote: (sourceNoteId: string, matchedText: string, targetTitle: string) => Promise<void>;
  applyTemplateToNewNote: (templateId: string, customTitle?: string) => Promise<NoteDocument>;
  setQuickOpenVisible: (visible: boolean) => void;
}

export const useNoteStore = create<NoteState>((set, get) => ({
  vaultPath: '~/Documents/LinkNote-Demo',
  vaultReady: false,
  notes: [],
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
        set({ vaultPath: 'Vault 폴더를 선택하세요', vaultReady: false, notes: [], activeNoteId: null });
        return;
      }
      try {
        const { info, notes } = await vaultAdapter.openVault(targetPath);
        const first = notes[0] ?? null;
        set({
          vaultPath: info.rootPath,
          vaultReady: true,
          notes,
          activeNoteId: first?.id ?? null,
          backlinks: first ? computeBacklinks(first, notes) : [],
          conflictMessage: null,
        });
      } catch {
        set({ vaultPath: 'Vault 폴더를 선택하세요', vaultReady: false, notes: [], activeNoteId: null });
      }
      return;
    }

    const { info, notes } = await vaultAdapter.openVault(rootPath ?? '~/Documents/LinkNote-Demo');
    const first = notes[0] ?? null;
    const backlinks = first ? computeBacklinks(first, notes) : [];
    set({
      vaultPath: info.rootPath,
      vaultReady: true,
      notes,
      activeNoteId: first?.id ?? null,
      backlinks,
    });
  },

  chooseVaultFolder: async () => {
    const picked = await vaultAdapter.pickVaultDirectory();
    if (!picked) return; // Cancelled: keep existing Vault intact
    await get().initVault(picked);
  },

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
  },

  createNote: async (title = '제목 없는 노트', initialContent?: string) => {
    const cleanTitle = title.trim() || '제목 없는 노트';
    const content = initialContent ?? `# ${cleanTitle}\n\n`;
    const filePath = `${cleanTitle.replace(/[\\/:*?"<>|]/g, '-')}.md`;
    const saved = await vaultAdapter.saveNote(filePath, cleanTitle, content);

    set((state) => {
      const notes = [saved, ...state.notes];
      return {
        notes,
        activeNoteId: saved.id,
        backlinks: computeBacklinks(saved, notes),
        lastSavedAt: saved.updatedAt,
        conflictMessage: null,
      };
    });

    return saved;
  },

  updateActiveContent: async (content: string, title?: string) => {
    const { notes, activeNoteId } = get();
    const current = notes.find((n) => n.id === activeNoteId);
    if (!current) return;

    const nextTitle = title ?? current.title;
    set({ isSaving: true });
    try {
      const saved = await vaultAdapter.saveNote(
        current.filePath,
        nextTitle,
        content,
        current.id,
        current.contentHash
      );

      set((state) => {
        const updatedNotes = state.notes.map((n) => (n.id === saved.id ? saved : n));
        return {
          notes: updatedNotes,
          isSaving: false,
          lastSavedAt: saved.updatedAt,
          conflictMessage: null,
          backlinks: computeBacklinks(saved, updatedNotes),
        };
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

    set((state) => {
      const updatedNotes = state.notes.map((n) => (n.id === saved.id ? saved : n));
      const active = updatedNotes.find((n) => n.id === activeNoteId) ?? null;
      return {
        notes: updatedNotes,
        lastSavedAt: saved.updatedAt,
        backlinks: active ? computeBacklinks(active, updatedNotes) : state.backlinks,
      };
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
