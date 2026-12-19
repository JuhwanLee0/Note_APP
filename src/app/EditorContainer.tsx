import { Check, Copy, LayoutTemplate, Lock, Pencil, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { NoteEditor } from '../components/Editor/NoteEditor';
import {
  NOTE_STATUSES,
  deriveFolderPath,
  type NoteStatus,
} from '../features/database/frontmatterProps';
import { useTrashAndHistoryStore } from '../features/history/trashAndHistoryStore';
import { useFolderSyncStore } from '../features/sync/folderSyncStore';
import { useTemplateStore } from '../features/templates/templateStore';
import { registerTitleFlusher } from '../stores/noteSaveQueue';
import { registerEditorFlusher, useNoteStore } from '../stores/noteStore';
import type { Navigation } from './useNavigation';
const STATUS_PILL_STYLE: Record<NoteStatus, React.CSSProperties> = {
  대기: {
    backgroundColor: 'var(--status-wait-bg)',
    color: 'var(--status-wait-fg)',
    borderColor: 'var(--status-wait-border)',
  },
  진행중: {
    backgroundColor: 'var(--status-prog-bg)',
    color: 'var(--status-prog-fg)',
    borderColor: 'var(--status-prog-border)',
  },
  완료: {
    backgroundColor: 'var(--status-done-bg)',
    color: 'var(--status-done-fg)',
    borderColor: 'var(--status-done-border)',
  },
};
export function EditorContainer({ navigation }: { navigation: Navigation }) {
  const { flushBeforeTransition, setTemplateGalleryOpen, setTemplateDraft } = navigation;
  const {
    vaultId,
    notes,
    metadataRecords,
    activeNoteId,
    deleteNote,
    saveNoteContent,
    updateMetadata,
    renameActiveNote,
    openOrCreateWikiLink,
    isNoteReadOnly,
    duplicateNoteAsLocalCopy,
  } = useNoteStore(
    useShallow((s) => ({
      vaultId: s.vaultId,
      notes: s.notes,
      metadataRecords: s.metadataRecords,
      activeNoteId: s.activeNoteId,
      deleteNote: s.deleteNote,
      saveNoteContent: s.saveNoteContent,
      updateMetadata: s.updateMetadata,
      renameActiveNote: s.renameActiveNote,
      openOrCreateWikiLink: s.openOrCreateWikiLink,
      isNoteReadOnly: s.isNoteReadOnly,
      duplicateNoteAsLocalCopy: s.duplicateNoteAsLocalCopy,
    })),
  );
  const { userEmail, getFolderConfig, isNoteExcluded, openSyncModal } = useFolderSyncStore(
    useShallow((s) => ({
      userEmail: s.userEmail,
      getFolderConfig: s.getFolderConfig,
      isNoteExcluded: s.isNoteExcluded,
      openSyncModal: s.openSyncModal,
    })),
  );
  const allTemplates = useTemplateStore(useShallow((s) => s.getAllTemplates()));
  const [renameFeedback, setRenameFeedback] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const isTitleComposingRef = useRef(false);
  const titleSaveTimerRef = useRef<number | null>(null);
  const pendingTitle = useRef<{ id: string; title: string } | null>(null);
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const recordVersion = useTrashAndHistoryStore((s) => s.recordVersion);
  useFolderSyncStore(
    useShallow((s) => [s.folders, s.excludedNoteIds, s.vaultAutoSync, s.personalSpaceId]),
  );
  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;
  const isActiveNoteReadOnly = activeNote ? isNoteReadOnly(activeNote.id) : false;
  const activeMeta = useMemo(
    () => (activeNote ? (metadataRecords.find((m) => m.noteId === activeNote.id) ?? null) : null),
    [activeNote, metadataRecords],
  );

  useEffect(() => {
    const initialTitle = activeNote?.title ?? '';
    setTitleDraft(initialTitle);
    pendingTitle.current = null;

    setTagDraft('');
    setIsRenaming(false);
    if (titleSaveTimerRef.current !== null) {
      window.clearTimeout(titleSaveTimerRef.current);
      titleSaveTimerRef.current = null;
    }
  }, [activeNote?.id]);

  useEffect(() => {
    setAssigneeDraft(activeMeta?.assignee ?? '');
  }, [activeNote?.id, activeMeta?.assignee]);

  useEffect(() => {
    if (activeNote && !pendingTitle.current && !isTitleComposingRef.current) {
      setTitleDraft(activeNote.title);
    }
  }, [activeNote?.title]);

  const flushTitleSave = useCallback(async () => {
    if (titleSaveTimerRef.current !== null) {
      window.clearTimeout(titleSaveTimerRef.current);
      titleSaveTimerRef.current = null;
    }
    while (pendingTitle.current) {
      const draft = pendingTitle.current;
      const current = useNoteStore.getState().notes.find((n) => n.id === draft.id);
      if (draft.title && current?.title !== draft.title) {
        await updateMetadata(draft.id, { title: draft.title }, true);
      }
      if (pendingTitle.current === draft) pendingTitle.current = null;
    }
  }, [updateMetadata]);

  useEffect(() => {
    registerTitleFlusher(flushTitleSave);
    return () => {
      registerTitleFlusher(null);
      if (titleSaveTimerRef.current !== null) window.clearTimeout(titleSaveTimerRef.current);
    };
  }, [flushTitleSave]);

  const scheduleTitleSave = (value: string, delay = 100) => {
    if (!activeNote || isActiveNoteReadOnly) return;
    pendingTitle.current = { id: activeNote.id, title: value.trim() };
    if (titleSaveTimerRef.current !== null) window.clearTimeout(titleSaveTimerRef.current);
    if (!isTitleComposingRef.current) {
      titleSaveTimerRef.current = window.setTimeout(() => {
        void flushTitleSave().catch(() => undefined);
      }, delay);
    }
  };

  const activeFolderPath = activeNote ? deriveFolderPath(activeNote.filePath) : '';
  const activeNoteIsExcluded = Boolean(
    activeNote &&
    vaultId &&
    (isNoteExcluded(activeNote.id, vaultId) ||
      getFolderConfig(activeFolderPath, vaultId).excluded === true),
  );
  const commitRename = async () => {
    if (!activeNote) return;
    const trimmed = renameDraft.trim();
    setIsRenaming(false);
    if (!trimmed || trimmed === activeNote.title) return;
    const updatedCount = await renameActiveNote(trimmed);
    setRenameFeedback(`이름 변경됨 · 백링크 ${updatedCount}건 자동 갱신`);
  };

  const commitAssignee = () => {
    if (!activeNote) return;
    const normalized = assigneeDraft.trim() || null;
    if (normalized !== (activeMeta?.assignee ?? null)) {
      void updateMetadata(activeNote.id, { assignee: normalized });
    }
  };

  const addTag = () => {
    if (!activeNote || !activeMeta) return;
    const nextTag = tagDraft.trim().replace(/^#/, '');
    if (!nextTag) return;
    if (!activeMeta.tags.includes(nextTag)) {
      void updateMetadata(activeNote.id, { tags: [...activeMeta.tags, nextTag] });
    }
    setTagDraft('');
  };

  const removeTag = (tag: string) => {
    if (!activeNote || !activeMeta) return;
    void updateMetadata(activeNote.id, {
      tags: activeMeta.tags.filter((t) => t !== tag),
    });
  };

  useEffect(() => {
    if (!renameFeedback) return;
    const timer = window.setTimeout(() => setRenameFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [renameFeedback]);
  if (!activeNote) return null;
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 py-9">
        {/* Quiet File Path + Inline Rename */}
        <div className="mb-3 flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          {isRenaming ? (
            <div className="flex flex-1 items-center gap-1.5">
              <input
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') void commitRename();
                  if (e.key === 'Escape') setIsRenaming(false);
                }}
                placeholder="새 파일 제목 (백링크 자동 갱신)"
                className="w-full max-w-xs rounded-md border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void commitRename()}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
              >
                <Check className="h-3 w-3" />
                <span>변경</span>
              </button>
              <button
                type="button"
                onClick={() => setIsRenaming(false)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <span className="truncate font-mono text-[11px]">{activeNote.filePath}</span>
          )}

          <div className="flex shrink-0 items-center gap-2">
            {renameFeedback && (
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                {renameFeedback}
              </span>
            )}
            {!isRenaming && (
              <div className="flex items-center gap-1.5">
                {userEmail && (
                  <button
                    type="button"
                    onClick={() => {
                      const folderExcl =
                        getFolderConfig(activeFolderPath, vaultId).excluded === true;
                      if (folderExcl) {
                        openSyncModal(activeFolderPath);
                        return;
                      }
                      void useNoteStore
                        .getState()
                        .toggleNoteExcluded(activeNote.id, !isNoteExcluded(activeNote.id, vaultId));
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                      activeNoteIsExcluded
                        ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] font-medium text-[var(--text-primary)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                    title={
                      activeNoteIsExcluded
                        ? '이 기기에만 보관 중 (클릭하여 다시 자동 동기화)'
                        : '이 노트만 동기화 제외 (이 기기에만 보관)'
                    }
                  >
                    <Lock className="h-3 w-3" />
                    <span>{activeNoteIsExcluded ? '이 기기만' : '동기화 제외'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setTemplateDraft({
                      name: activeNote.title,
                      description: '현재 노트에서 만든 내 템플릿',
                      content: activeNote.content,
                    });
                    setTemplateGalleryOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  title="현재 노트를 재사용 가능한 내 템플릿으로 저장"
                >
                  <LayoutTemplate className="h-3 w-3" />
                  <span>템플릿 저장</span>
                </button>
                <button
                  type="button"
                  disabled={isActiveNoteReadOnly}
                  onClick={() => {
                    setRenameDraft(activeNote.title);
                    setIsRenaming(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  title="파일명 변경 및 모든 [[위키링크]] 자동 갱신"
                >
                  <Pencil className="h-3 w-3" />
                  <span>이름 변경</span>
                </button>
                <button
                  type="button"
                  disabled={isActiveNoteReadOnly}
                  onClick={() => void deleteNote(activeNote.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:border-[var(--danger-border)] hover:text-[var(--danger-fg)]"
                  title="휴지통으로 이동 (최대 30일 · Vault별 최근 100개)"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </div>

        {isActiveNoteReadOnly && (
          <div className="mb-3 flex items-center gap-3 text-xs text-[var(--text-secondary)]">
            읽기 전용
            <button
              type="button"
              className="inline-flex items-center gap-1 text-[var(--accent)]"
              onClick={() => void duplicateNoteAsLocalCopy(activeNote.id)}
            >
              <Copy className="h-3 w-3" /> 로컬 사본 만들기
            </button>
          </div>
        )}
        {/* Editorial Page Title (Korean IME & Cmd+A Delete Safe) */}
        <input
          readOnly={isActiveNoteReadOnly}
          value={titleDraft}
          onCompositionStart={() => {
            isTitleComposingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            isTitleComposingRef.current = false;
            const val = e.currentTarget.value;
            setTitleDraft(val);
            scheduleTitleSave(val);
          }}
          onChange={(e) => {
            const val = e.target.value;
            setTitleDraft(val);
            scheduleTitleSave(val, isTitleComposingRef.current ? 220 : 100);
          }}
          onBlur={() => {
            if (!isTitleComposingRef.current) {
              void flushTitleSave().catch(() => undefined);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || isTitleComposingRef.current) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              void flushTitleSave().catch(() => undefined);
              e.currentTarget.blur();
            }
          }}
          className="mb-4 bg-transparent text-[32px] font-bold leading-tight tracking-[-0.025em] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
          placeholder="제목 없는 노트"
        />

        {/* Notion-Style Inline Property Bar */}
        {activeMeta && (
          <fieldset
            disabled={isActiveNoteReadOnly}
            className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-[var(--border-hairline)] py-2.5 text-xs"
          >
            {/* Status */}
            <div className="flex items-center gap-2">
              <span className="text-[var(--text-muted)]">상태</span>
              <select
                value={activeMeta.status}
                onChange={(e) =>
                  void updateMetadata(activeNote.id, {
                    status: e.target.value as NoteStatus,
                  })
                }
                style={STATUS_PILL_STYLE[activeMeta.status]}
                className="cursor-pointer rounded-md border px-2 py-0.5 text-xs font-medium focus:outline-none"
              >
                {NOTE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {/* Due Date */}
            <div className="flex items-center gap-2">
              <span className="text-[var(--text-muted)]">마감일</span>
              <input
                type="date"
                value={activeMeta.dueDate ?? ''}
                onChange={(e) =>
                  void updateMetadata(activeNote.id, {
                    dueDate: e.target.value || null,
                  })
                }
                className="rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-hairline)] focus:border-[var(--accent)] focus:bg-[var(--bg-subtle)] focus:outline-none"
              />
            </div>

            {/* Assignee */}
            <div className="flex items-center gap-2">
              <span className="text-[var(--text-muted)]">담당자</span>
              <div className="flex items-center gap-1.5">
                {assigneeDraft.trim() && (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[10px] font-semibold text-[var(--accent)]">
                    {assigneeDraft.trim().slice(0, 1)}
                  </span>
                )}
                <input
                  type="text"
                  value={assigneeDraft}
                  placeholder="미지정"
                  onChange={(e) => setAssigneeDraft(e.target.value)}
                  onBlur={commitAssignee}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-20 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] hover:border-[var(--border-hairline)] focus:border-[var(--accent)] focus:bg-[var(--bg-subtle)] focus:outline-none"
                />
              </div>
            </div>

            {/* Tags */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[var(--text-muted)]">태그</span>
              {activeMeta.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => removeTag(tag)}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    title="태그 삭제"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addTag();
                  }
                }}
                placeholder="+ 태그"
                className="w-16 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-[var(--text-primary)] placeholder-[var(--text-muted)] hover:border-[var(--border-hairline)] focus:border-[var(--accent)] focus:bg-[var(--bg-subtle)] focus:outline-none"
              />
            </div>
          </fieldset>
        )}

        {/* Rich Markdown Editor */}
        <NoteEditor
          readOnly={isActiveNoteReadOnly}
          note={activeNote}
          allNotes={notes}
          templates={allTemplates}
          onSaveMarkdown={async (md, noteId) => {
            const current = notes.find((n) => n.id === noteId);
            if (vaultId && current) {
              recordVersion(vaultId, { ...current, content: md }, 'auto');
            }
            await saveNoteContent(noteId, md);
          }}
          onRegisterFlush={registerEditorFlusher}
          onClickWikiLink={(target) => {
            void (async () => {
              if (!(await flushBeforeTransition())) return;
              await openOrCreateWikiLink(target);
            })();
          }}
        />
      </div>
    </div>
  );
}
