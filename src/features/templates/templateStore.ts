import { create } from 'zustand';
import { useFolderSyncStore } from '../sync/folderSyncStore';
import { spaceManifestManager } from '../sync/spaceManifest';
import { DEFAULT_TEMPLATES } from './defaultTemplates';
import type { NoteTemplate, TemplateCategory } from './templateEngine';

const CUSTOM_TEMPLATES_KEY = 'linknote_custom_templates_v1';

function loadPersistedCustomTemplates(): NoteTemplate[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CUSTOM_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is NoteTemplate =>
        Boolean(t) &&
        typeof t === 'object' &&
        typeof (t as NoteTemplate).id === 'string' &&
        typeof (t as NoteTemplate).name === 'string' &&
        typeof (t as NoteTemplate).content === 'string'
    );
  } catch {
    return [];
  }
}

function savePersistedCustomTemplates(templates: NoteTemplate[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CUSTOM_TEMPLATES_KEY, JSON.stringify(templates));
  } catch {
    // ignore storage quota errors
  }
}

function publishTemplateToPersonalSpace(template: NoteTemplate): void {
  const { userEmail, personalSpaceId } = useFolderSyncStore.getState();
  if (!userEmail || !personalSpaceId) return;
  spaceManifestManager.getOrCreateSession(personalSpaceId).upsertTemplate(template);
}

export interface CreateTemplateInput {
  name: string;
  description?: string;
  category?: TemplateCategory;
  content: string;
  defaultFolder?: string | null;
  defaultTags?: string[];
}

interface TemplateStore {
  /** Includes tombstones (`deletedAt !== null`) for multi-device deletion sync. */
  customTemplates: NoteTemplate[];
  getActiveCustomTemplates: () => NoteTemplate[];
  getAllTemplates: () => NoteTemplate[];
  createCustomTemplate: (input: CreateTemplateInput) => NoteTemplate;
  updateCustomTemplate: (
    id: string,
    patch: Partial<Omit<NoteTemplate, 'id' | 'isCustom'>>
  ) => NoteTemplate | null;
  deleteCustomTemplate: (id: string) => void;
  duplicateAsCustom: (source: NoteTemplate) => NoteTemplate;
  importTemplates: (imported: NoteTemplate[]) => NoteTemplate[];
  reconcileRemoteTemplates: (remote: NoteTemplate[]) => void;
  pushAllLocalTemplatesToSpace: (spaceId: string) => void;
}

export const useTemplateStore = create<TemplateStore>((set, get) => ({
  customTemplates: loadPersistedCustomTemplates(),

  getActiveCustomTemplates: () => {
    return get()
      .customTemplates.filter((t) => !t.deletedAt)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  },

  getAllTemplates: () => {
    const activeCustom = get().getActiveCustomTemplates();
    return [...activeCustom, ...DEFAULT_TEMPLATES];
  },

  createCustomTemplate: (input) => {
    const now = Date.now();
    const created: NoteTemplate = {
      id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim() || '새 템플릿',
      description: input.description?.trim() || '사용자 정의 템플릿',
      category: input.category ?? 'custom',
      content: input.content,
      defaultFolder: input.defaultFolder ?? null,
      defaultTags: input.defaultTags ?? [],
      isCustom: true,
      updatedAt: now,
      deletedAt: null,
    };
    const next = [created, ...get().customTemplates];
    savePersistedCustomTemplates(next);
    set({ customTemplates: next });
    publishTemplateToPersonalSpace(created);
    return created;
  },

  updateCustomTemplate: (id, patch) => {
    const cur = get().customTemplates;
    const idx = cur.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    const existing = cur[idx];
    const updated: NoteTemplate = {
      ...existing,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
      description:
        patch.description !== undefined
          ? patch.description.trim()
          : existing.description,
      isCustom: true,
      updatedAt: Math.max(Date.now(), (existing.updatedAt ?? 0) + 1),
      deletedAt: null,
    };
    const next = [...cur];
    next[idx] = updated;
    savePersistedCustomTemplates(next);
    set({ customTemplates: next });
    publishTemplateToPersonalSpace(updated);
    return updated;
  },

  deleteCustomTemplate: (id) => {
    const cur = get().customTemplates;
    const idx = cur.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const existing = cur[idx];
    const now = Math.max(Date.now(), (existing.updatedAt ?? 0) + 1);
    const tombstone: NoteTemplate = {
      ...existing,
      deletedAt: now,
      updatedAt: now,
    };
    const next = [...cur];
    next[idx] = tombstone;
    savePersistedCustomTemplates(next);
    set({ customTemplates: next });
    publishTemplateToPersonalSpace(tombstone);
  },

  duplicateAsCustom: (source) => {
    return get().createCustomTemplate({
      name: `${source.name} (내 버전)`,
      description: source.description,
      category: source.category === 'custom' ? 'custom' : source.category,
      content: source.content,
      defaultFolder: source.defaultFolder ?? null,
      defaultTags: source.defaultTags ? [...source.defaultTags] : [],
    });
  },

  importTemplates: (imported) => {
    if (imported.length === 0) return [];
    const now = Date.now();
    const normalized: NoteTemplate[] = imported.map((t, idx) => ({
      ...t,
      id: t.id || `tpl-${crypto.randomUUID().slice(0, 8)}`,
      isCustom: true,
      updatedAt: now + idx,
      deletedAt: null,
    }));
    const next = [...normalized, ...get().customTemplates];
    savePersistedCustomTemplates(next);
    set({ customTemplates: next });
    for (const tpl of normalized) {
      publishTemplateToPersonalSpace(tpl);
    }
    return normalized;
  },

  reconcileRemoteTemplates: (remote) => {
    const byId = new Map<string, NoteTemplate>(
      get().customTemplates.map((t) => [t.id, t])
    );
    let changed = false;

    for (const r of remote) {
      const local = byId.get(r.id);
      if (!local || (r.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
        byId.set(r.id, { ...r, isCustom: true });
        changed = true;
      }
    }

    if (changed) {
      const next = Array.from(byId.values());
      savePersistedCustomTemplates(next);
      set({ customTemplates: next });
    }
  },

  pushAllLocalTemplatesToSpace: (spaceId) => {
    const session = spaceManifestManager.getSession(spaceId);
    if (!session) return;
    const remoteById = new Map(session.getAllTemplates().map((t) => [t.id, t]));
    for (const local of get().customTemplates) {
      const remote = remoteById.get(local.id);
      if (!remote || (local.updatedAt ?? 0) > (remote.updatedAt ?? 0)) {
        session.upsertTemplate(local);
      }
    }
  },
}));
