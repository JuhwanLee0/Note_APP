import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Calendar,
  Check,
  Download,
  FileEdit,
  Folder,
  FolderOpen,
  Globe,
  HardDrive,
  History,
  Home,
  Kanban,
  LayoutTemplate,
  Lock,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  Search,
  Settings2,
  Share2,
  Sun,
  Table2,
  Trash2,
  UserCheck,
  Users,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { CalendarView } from './components/Database/CalendarView';
import { KanbanView } from './components/Database/KanbanView';
import { TableView } from './components/Database/TableView';
import { NoteEditor } from './components/Editor/NoteEditor';
import { GraphView } from './components/Graph/GraphView';
import { HomeView } from './components/Home/HomeView';
import { AccountModal } from './components/Modals/AccountModal';
import { ExportModal } from './components/Modals/ExportModal';
import { FolderSyncModal } from './components/Modals/FolderSyncModal';
import { GoogleDriveBackupModal } from './components/Modals/GoogleDriveBackupModal';
import { QuickCaptureModal } from './components/Modals/QuickCaptureModal';
import { QuickOpenModal } from './components/Modals/QuickOpenModal';
import { SettingsModal } from './components/Modals/SettingsModal';
import { SharePublishModal } from './components/Modals/SharePublishModal';
import {
  TemplateGalleryModal,
  type TemplateInitialDraft,
} from './components/Modals/TemplateGalleryModal';
import { TrashModal } from './components/Modals/TrashModal';
import { VersionHistoryModal } from './components/Modals/VersionHistoryModal';
import { WebClipperModal } from './components/Modals/WebClipperModal';
import { BacklinksPanel } from './components/Sidebar/BacklinksPanel';
import { SwipeableNoteItem } from './components/Sidebar/SwipeableNoteItem';
import {
  NOTE_STATUSES,
  deriveFolderPath,
  type NoteStatus,
} from './features/database/frontmatterProps';
import { useTrashAndHistoryStore } from './features/history/trashAndHistoryStore';
import { useFolderSyncStore } from './features/sync/folderSyncStore';
import { useTemplateStore } from './features/templates/templateStore';
import { useTheme } from './lib/theme';
import { useOnlineStatus } from './lib/useOnlineStatus';
import { isTauriEnv } from './lib/vaultAdapter';
import {
  flushPendingEditorSave,
  registerEditorFlusher,
  useNoteStore,
} from './stores/noteStore';

type ViewMode = 'home' | 'editor' | 'table' | 'kanban' | 'calendar' | 'graph';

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

export default function App() {
  const {
    vaultId,
    vaultPath,
    vaultReady,
    notes,
    metadataRecords,
    folders,
    selectedFolder,
    activeNoteId,
    backlinks,
    isSaving,
    lastSavedAt,
    conflictMessage,
    quickOpenVisible,
    initVault,
    refreshIndexState,
    refreshChangedPaths,
    chooseVaultFolder,
    createFolder,
    moveNoteToFolder,
    setSelectedFolder,
    clearConflict,
    selectNote,
    createNote,
    deleteNote,
    saveNoteContent,
    updateMetadata,
    renameActiveNote,
    openOrCreateWikiLink,
    linkMentionInNote,
    applyTemplateToNewNote,
    setQuickOpenVisible,
  } = useNoteStore();

  const { theme, toggleTheme } = useTheme();
  const isOnline = useOnlineStatus();
  const { recordVersion, trash: trashItems } = useTrashAndHistoryStore();

  const [leftSidebarOpen, setLeftSidebarOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 768
  );
  const [rightPanelOpen, setRightPanelOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024
  );
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const [templateDraft, setTemplateDraft] = useState<TemplateInitialDraft | null>(null);
  const customTemplatesState = useTemplateStore((s) => s.customTemplates);
  const getAllTemplates = useTemplateStore((s) => s.getAllTemplates);
  const allTemplates = useMemo(
    () => getAllTemplates(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customTemplatesState, getAllTemplates]
  );
  const [viewMode, setViewMode] = useState<ViewMode>('editor');
  const [webClipperOpen, setWebClipperOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [renameFeedback, setRenameFeedback] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const newFolderBoxRef = useRef<HTMLDivElement>(null);
  const newFolderBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isCreatingFolder) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        (newFolderBoxRef.current && newFolderBoxRef.current.contains(target)) ||
        (newFolderBtnRef.current && newFolderBtnRef.current.contains(target))
      ) {
        return;
      }
      setIsCreatingFolder(false);
      setNewFolderDraft('');
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [isCreatingFolder]);
  const [titleDraft, setTitleDraft] = useState('');
  const isTitleComposingRef = useRef(false);
  const titleSaveTimerRef = useRef<number | null>(null);
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');

  const {
    folders: syncFolders,
    excludedNoteIds,
    syncStatus,
    conflicts,
    userEmail,
    userName,
    activeSyncFolderModal,
    pendingVaultSyncPrompt,
    vaultAutoSync,
    getFolderConfig,
    isNoteExcluded,
    getExcludedFolderPaths,
    getExcludedNoteCount,
    setVaultAutoSync,
    setPendingVaultSyncPrompt,
    openSyncModal,
    joinInviteCode,
  } = useFolderSyncStore();
  void syncFolders;
  void excludedNoteIds;
  void vaultAutoSync;

  // Reconnect active note WS when returning to this browser tab (Safari suspends background WS)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && userEmail) {
        void useNoteStore.getState().reconnectSyncNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [userEmail]);

  const wasOnlineRef = useRef(isOnline);
  useEffect(() => {
    if (!wasOnlineRef.current && isOnline && userEmail) {
      void useNoteStore.getState().reconnectSyncNow();
    }
    wasOnlineRef.current = isOnline;
  }, [isOnline, userEmail]);

  const vaultTrashCount = useMemo(
    () => (vaultId ? trashItems.filter((t) => t.vaultId === vaultId).length : 0),
    [trashItems, vaultId]
  );

  // Auto-handle ?invite=<code> links shared in group chats
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('invite');
    if (inviteCode) {
      void joinInviteCode(inviteCode).finally(() => {
        params.delete('invite');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      });
    }
  }, [joinInviteCode]);

  const switchViewMode = useCallback(async (nextMode: ViewMode) => {
    await flushPendingEditorSave();
    setViewMode(nextMode);
  }, []);

  const handleSelectNote = useCallback(
    async (noteId: string, openEditor = false) => {
      await flushPendingEditorSave();
      setIsRenaming(false);
      selectNote(noteId);
      if (openEditor) setViewMode('editor');
    },
    [selectNote]
  );

  useEffect(() => {
    initVault();
  }, [initVault]);

  // Sync across tabs in the same browser profile when localStorage changes
  useEffect(() => {
    if (isTauriEnv()) return;
    const onStorage = (e: StorageEvent) => {
      if (!e.key) return;
      if (e.key.startsWith('linknote_demo_vault_v3:')) {
        void refreshIndexState();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refreshIndexState]);

  useEffect(() => {
    if (!isTauriEnv()) return;
    let unlisten: (() => void) | undefined;
    listen<{ paths?: string[] } | null>('vault:changed', (event) => {
      const paths = event.payload?.paths ?? [];
      void refreshChangedPaths(paths);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [refreshChangedPaths]);

  useEffect(() => {
    const isDesktopApp = isTauriEnv();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const key = e.key.toLowerCase();

      // Safe cross-platform shortcuts that do not override macOS Safari system shortcuts
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && key === 'k') {
        e.preventDefault();
        setQuickOpenVisible(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === '\\') {
        e.preventDefault();
        setLeftSidebarOpen((v) => !v);
        return;
      }

      // In web browsers (Safari/Chrome), NEVER hijack Cmd+N / Cmd+Shift+N / Cmd+G.
      // Use Option/Alt (⌥) or Ctrl+Shift instead; reserve Cmd+N/G for the native Tauri app.
      if (isDesktopApp) {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && key === 'n') {
          e.preventDefault();
          setQuickCaptureOpen(true);
        } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && key === 'n') {
          e.preventDefault();
          void (async () => {
            await flushPendingEditorSave();
            setViewMode('editor');
            await createNote('새 노트');
          })();
        } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && key === 'g') {
          e.preventDefault();
          void switchViewMode(viewMode === 'graph' ? 'editor' : 'graph');
        }
      } else {
        if (e.altKey && e.shiftKey && !e.metaKey && key === 'n') {
          e.preventDefault();
          setQuickCaptureOpen(true);
        } else if (e.altKey && !e.shiftKey && !e.metaKey && key === 'n') {
          e.preventDefault();
          void (async () => {
            await flushPendingEditorSave();
            setViewMode('editor');
            await createNote('새 노트');
          })();
        } else if (e.altKey && !e.shiftKey && !e.metaKey && key === 'g') {
          e.preventDefault();
          void switchViewMode(viewMode === 'graph' ? 'editor' : 'graph');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createNote, setQuickOpenVisible, switchViewMode, viewMode]);

  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      const fp = deriveFolderPath(n.filePath);
      if (fp) counts.set(fp, (counts.get(fp) ?? 0) + 1);
    }
    return counts;
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const base = selectedFolder
      ? notes.filter((n) => deriveFolderPath(n.filePath) === selectedFolder)
      : notes;
    return [...base].sort(
      (a, b) =>
        b.updatedAt - a.updatedAt ||
        a.title.localeCompare(b.title, 'ko') ||
        a.id.localeCompare(b.id)
    );
  }, [notes, selectedFolder]);

  const filteredMetadata = useMemo(() => {
    if (!selectedFolder) return metadataRecords;
    return metadataRecords.filter((m) => m.folderPath === selectedFolder);
  }, [metadataRecords, selectedFolder]);

  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;
  const activeMeta = useMemo(
    () => (activeNote ? metadataRecords.find((m) => m.noteId === activeNote.id) ?? null : null),
    [activeNote, metadataRecords]
  );

  useEffect(() => {
    setTitleDraft(activeNote?.title ?? '');
    setAssigneeDraft(activeMeta?.assignee ?? '');
    setTagDraft('');
    setIsRenaming(false);
    if (titleSaveTimerRef.current !== null) {
      window.clearTimeout(titleSaveTimerRef.current);
      titleSaveTimerRef.current = null;
    }
  }, [activeNote?.id, activeMeta?.assignee]);

  // Apply remote title updates live when the user isn't actively typing/composing the title
  useEffect(() => {
    if (!activeNote) return;
    if (!isTitleComposingRef.current && titleSaveTimerRef.current === null) {
      setTitleDraft(activeNote.title);
    }
  }, [activeNote?.title]);

  const scheduleTitleSave = useCallback(
    (nextTitle: string, delayMs = 100) => {
      if (!activeNote) return;
      if (titleSaveTimerRef.current !== null) {
        window.clearTimeout(titleSaveTimerRef.current);
      }
      const noteId = activeNote.id;
      const content = activeNote.content;
      titleSaveTimerRef.current = window.setTimeout(() => {
        titleSaveTimerRef.current = null;
        const trimmed = nextTitle.trim();
        if (trimmed) {
          void saveNoteContent(noteId, content, trimmed);
        }
      }, delayMs);
    },
    [activeNote, saveNoteContent]
  );

  const flushTitleSave = useCallback(
    (rawTitle: string) => {
      if (!activeNote) return;
      if (titleSaveTimerRef.current !== null) {
        window.clearTimeout(titleSaveTimerRef.current);
        titleSaveTimerRef.current = null;
      }
      const trimmed = rawTitle.trim();
      if (trimmed && trimmed !== activeNote.title) {
        void saveNoteContent(activeNote.id, activeNote.content, trimmed);
      }
    },
    [activeNote, saveNoteContent]
  );

  const excludedItemCount = useMemo(() => {
    if (!vaultId || !userEmail) return 0;
    return getExcludedFolderPaths(vaultId).length + getExcludedNoteCount(vaultId);
  }, [excludedNoteIds, getExcludedFolderPaths, getExcludedNoteCount, syncFolders, userEmail, vaultId]);

  const activeFolderPath = activeNote ? deriveFolderPath(activeNote.filePath) : '';
  const activeNoteIsExcluded = Boolean(
    activeNote &&
      vaultId &&
      (isNoteExcluded(activeNote.id, vaultId) ||
        getFolderConfig(activeFolderPath, vaultId).excluded === true)
  );
  const targetSyncFolder = activeNote ? activeFolderPath : selectedFolder ?? '';

  const commitRename = async () => {
    if (!activeNote) return;
    const trimmed = renameDraft.trim();
    setIsRenaming(false);
    if (!trimmed || trimmed === activeNote.title) return;
    const updatedCount = await renameActiveNote(trimmed);
    setRenameFeedback(`이름 변경됨 · 백링크 ${updatedCount}건 자동 갱신`);
    window.setTimeout(() => setRenameFeedback(null), 3500);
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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Sidebar (responsive drawer on mobile, static pane on md+) */}
      {leftSidebarOpen && (
        <aside className="fixed inset-y-0 left-0 z-40 flex w-[248px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3 py-3 shadow-lg md:static md:z-auto md:shadow-none">
          {/* Brand + Primary CTA */}
          <div className="mb-3 flex items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={() => void switchViewMode('home')}
              className="flex items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-[var(--bg-subtle)]"
              title="홈 화면으로 이동"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-xs font-bold text-white">
                L
              </span>
              <span className="text-[14px] font-bold tracking-tight text-[var(--text-primary)]">
                LinkNote
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  await flushPendingEditorSave();
                  setViewMode('editor');
                  await createNote('새 노트');
                })();
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
              title={isTauriEnv() ? '새 노트 만들기 (Cmd+N)' : '새 노트 만들기 (Option+N)'}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>새 노트</span>
            </button>
          </div>

          {/* Vault Selector */}
          <button
            type="button"
            onClick={() => chooseVaultFolder()}
            className="mb-2 flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            title="로컬 Vault 폴더 변경"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span className="truncate">{vaultPath}</span>
          </button>

          {/* Quick Open Search */}
          <button
            type="button"
            onClick={() => setQuickOpenVisible(true)}
            className="mb-3 flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              <span>빠른 검색</span>
            </span>
            <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              ⌘K
            </kbd>
          </button>

          {/* Quick Actions */}
          <div className="mb-4 space-y-0.5">
            <button
              type="button"
              onClick={() => void switchViewMode('home')}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                viewMode === 'home'
                  ? 'bg-[var(--bg-active)] font-medium text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Home
                className={`h-3.5 w-3.5 ${
                  viewMode === 'home' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
              />
              <span>홈</span>
            </button>
            <button
              type="button"
              onClick={() => setQuickCaptureOpen(true)}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              title={isTauriEnv() ? '빠른 메모 (Cmd+Shift+N)' : '빠른 메모 (Option+Shift+N)'}
            >
              <span className="flex items-center gap-2">
                <Zap className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>빠른 메모</span>
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {isTauriEnv() ? '⇧⌘N' : '⇧⌥N'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setWebClipperOpen(true)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Globe className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>웹 클리퍼</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTemplateDraft(null);
                setTemplateGalleryOpen(true);
              }}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                <LayoutTemplate className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>템플릿</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">{allTemplates.length}</span>
            </button>
          </div>

          {/* Folders (always visible + create new folder) */}
          <div className="mb-4">
            <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-semibold text-[var(--text-muted)]">
              <span>폴더</span>
              <button
                ref={newFolderBtnRef}
                type="button"
                onClick={() => {
                  setIsCreatingFolder((v) => !v);
                  setNewFolderDraft('');
                }}
                className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                title="새 폴더 만들기"
              >
                <Plus className="h-3 w-3" />
                <span>새 폴더</span>
              </button>
            </div>
            {isCreatingFolder && (
              <div ref={newFolderBoxRef} className="mb-1.5 flex items-center gap-1 px-1">
                <input
                  autoFocus
                  value={newFolderDraft}
                  onChange={(e) => setNewFolderDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter') {
                      const created = createFolder(newFolderDraft);
                      if (created) {
                        setIsCreatingFolder(false);
                        setNewFolderDraft('');
                      }
                    } else if (e.key === 'Escape') {
                      setIsCreatingFolder(false);
                      setNewFolderDraft('');
                    }
                  }}
                  placeholder="폴더 이름 (예: 개인, 프로젝트)"
                  className="min-w-0 flex-1 rounded-md border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const created = createFolder(newFolderDraft);
                    if (created) {
                      setIsCreatingFolder(false);
                      setNewFolderDraft('');
                    }
                  }}
                  className="rounded-md bg-[var(--accent)] px-2 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  추가
                </button>
              </div>
            )}
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => setSelectedFolder(null)}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverFolder !== '__root__') setDragOverFolder('__root__');
                }}
                onDragLeave={() => {
                  if (dragOverFolder === '__root__') setDragOverFolder(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverFolder(null);
                  const noteId =
                    e.dataTransfer.getData('application/x-linknote-note-id') ||
                    e.dataTransfer.getData('text/plain');
                  if (noteId) void moveNoteToFolder(noteId, null);
                }}
                className={`flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-left text-xs transition-colors ${
                  dragOverFolder === '__root__'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                    : selectedFolder === null
                    ? 'border-transparent bg-[var(--bg-active)] font-medium text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
                title="노트를 여기로 드래그하면 (루트)로 이동합니다"
              >
                <span className="flex items-center gap-2">
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span>전체 노트</span>
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">{notes.length}</span>
              </button>
              {folders.map((folder) => {
                const syncCfg = getFolderConfig(folder, vaultId);
                const isShared = syncCfg.syncMode === 'cloud_shared';
                const isExcluded = syncCfg.excluded === true;
                const FolderIcon = isShared ? Users : isExcluded ? Lock : Folder;
                const count = folderCounts.get(folder) ?? 0;
                const isDropTarget = dragOverFolder === folder;
                return (
                  <div
                    key={folder}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverFolder !== folder) setDragOverFolder(folder);
                    }}
                    onDragLeave={() => {
                      if (dragOverFolder === folder) setDragOverFolder(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverFolder(null);
                      const noteId =
                        e.dataTransfer.getData('application/x-linknote-note-id') ||
                        e.dataTransfer.getData('text/plain');
                      if (noteId) void moveNoteToFolder(noteId, folder);
                    }}
                    className={`group flex items-center gap-0.5 rounded-md border transition-colors ${
                      isDropTarget
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-transparent'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedFolder(folder)}
                      className={`flex min-w-0 flex-1 items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                        isDropTarget
                          ? 'font-medium text-[var(--accent)]'
                          : selectedFolder === folder
                          ? 'bg-[var(--bg-active)] font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                      title={
                        isShared
                          ? '팀 공유 폴더 (노트를 드래그해서 이동)'
                          : isExcluded
                          ? '이 기기에만 보관 (노트를 드래그해서 이동)'
                          : '노트를 드래그해서 이 폴더로 이동'
                      }
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isShared ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                          }`}
                        />
                        <span className="truncate">{folder}</span>
                      </span>
                      <span className="ml-2 text-[11px] text-[var(--text-muted)]">{count}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openSyncModal(folder)}
                      className="rounded p-1 text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                      title="폴더 공유 · 동기화 설정"
                    >
                      <Settings2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Notes List */}
          <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-semibold text-[var(--text-muted)]">
            <span>노트</span>
            <span>{filteredNotes.length}</span>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto">
            {filteredNotes.map((n) => {
              const noteFolder = deriveFolderPath(n.filePath);
              const localOnly = Boolean(
                vaultId &&
                  userEmail &&
                  (isNoteExcluded(n.id, vaultId) ||
                    getFolderConfig(noteFolder, vaultId).excluded === true)
              );
              return (
                <SwipeableNoteItem
                  key={n.id}
                  note={n}
                  isActive={n.id === activeNoteId}
                  isLocalOnly={localOnly}
                  onSelect={() => {
                    void handleSelectNote(n.id, true);
                    if (typeof window !== 'undefined' && window.innerWidth < 768) {
                      setLeftSidebarOpen(false);
                    }
                  }}
                  onDelete={() => void deleteNote(n.id)}
                />
              );
            })}
          </div>

          {/* Sidebar Footer: Account, Google Drive Backup, Trash */}
          <div className="mt-2 space-y-0.5 border-t border-[var(--border-hairline)] pt-2">
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <UserCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">{userEmail ? userName : '로그인 · 그룹 초대'}</span>
              </span>
              {userEmail && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />}
            </button>
            <button
              type="button"
              onClick={() => setBackupOpen(true)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <HardDrive className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <span>구글 드라이브 백업</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <span>설정</span>
            </button>
            <button
              type="button"
              onClick={() => setTrashOpen(true)}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                <Trash2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span>휴지통</span>
              </span>
              {vaultTrashCount > 0 && (
                <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                  {vaultTrashCount}
                </span>
              )}
            </button>
          </div>
        </aside>
      )}

      {/* Center Area */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Top Slim Header (44px) */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 text-xs">
          {/* Left: Sidebar Toggle + Breadcrumb */}
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setLeftSidebarOpen((v) => !v)}
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              title="사이드바 토글 (Cmd+\)"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-1.5 truncate text-xs text-[var(--text-muted)]">
              {viewMode === 'home' ? (
                <span className="truncate font-medium text-[var(--text-primary)]">홈</span>
              ) : (
                <>
                  {activeFolderPath && (
                    <>
                      <span className="truncate">{activeFolderPath}</span>
                      <span>/</span>
                    </>
                  )}
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {activeNote ? activeNote.title : selectedFolder ?? '전체 노트'}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Center: Single-Line Segmented View Switcher */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
            {(
              [
                ['editor', '에디터', FileEdit],
                ['table', '표', Table2],
                ['kanban', '칸반', Kanban],
                ['calendar', '캘린더', Calendar],
                ['graph', '그래프', Network],
              ] as const
            ).map(([mode, label, Icon]) => {
              const isSelected = viewMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void switchViewMode(mode)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition-all ${
                    isSelected
                      ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Right: Share + Export + History + Sync + Offline + Theme + Right Panel */}
          <div className="flex shrink-0 items-center gap-1.5">
            {!isOnline && (
              <span
                style={{
                  backgroundColor: 'var(--warning-bg)',
                  color: 'var(--warning-fg)',
                  borderColor: 'var(--warning-border)',
                }}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium"
                title="오프라인 저장 중 · 인터넷 연결 시 자동 동기화됩니다"
              >
                <WifiOff className="h-3 w-3" />
                <span className="hidden sm:inline">오프라인 저장 중</span>
              </span>
            )}

            {activeNote && (
              <>
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  title="PDF · PPT · PNG · JPEG · MD 내보내기"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">내보내기</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  title="버전 기록 (되돌리기)"
                >
                  <History className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  title="읽기 전용 웹 페이지 발행"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">웹 공유</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                if (!userEmail) {
                  setAccountOpen(true);
                  return;
                }
                openSyncModal(targetSyncFolder);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              title={
                !userEmail
                  ? '로그인하여 모든 기기 자동 동기화 시작'
                  : `폴더 설정 · ${targetSyncFolder || '(루트)'}`
              }
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  !userEmail
                    ? 'bg-[var(--text-muted)]'
                    : conflicts.length > 0 || syncStatus === 'conflict'
                    ? 'bg-amber-500'
                    : !isOnline || syncStatus === 'offline'
                    ? 'bg-[var(--text-muted)]'
                    : syncStatus === 'connecting'
                    ? 'animate-pulse bg-[var(--accent)]'
                    : 'bg-[var(--accent)]'
                }`}
              />
              <span>
                {!userEmail
                  ? '로그인하여 동기화'
                  : conflicts.length > 0 || syncStatus === 'conflict'
                  ? `충돌 확인 (${conflicts.length})`
                  : !isOnline || syncStatus === 'offline'
                  ? '오프라인 저장 중'
                  : syncStatus === 'connecting'
                  ? '동기화 중...'
                  : excludedItemCount > 0
                  ? `자동 동기화됨 · ${excludedItemCount}개 제외`
                  : '자동 동기화됨'}
              </span>
            </button>

            <span className="hidden whitespace-nowrap text-[11px] text-[var(--text-muted)] xl:inline">
              {isSaving ? '저장 중...' : lastSavedAt ? '로컬 저장됨' : '준비됨'}
            </span>

            <div className="h-3.5 w-px bg-[var(--border-hairline)]" />

            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              title={theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}
            >
              {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            </button>

            {activeNote && viewMode === 'editor' && (
              <button
                type="button"
                onClick={() => setRightPanelOpen((v) => !v)}
                className={`rounded-md p-1.5 transition-colors ${
                  rightPanelOpen
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
                title="연결된 노트 패널 토글"
              >
                <PanelRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        {/* Secondary Vault Auto-Sync Confirmation Banner */}
        {pendingVaultSyncPrompt && userEmail && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-6 py-2 text-xs">
            <span className="text-[var(--text-secondary)]">
              새 Vault(<strong className="text-[var(--text-primary)]">{pendingVaultSyncPrompt.vaultPath}</strong>)를 열었습니다. 내 클라우드({userEmail})와 자동 동기화할까요?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setVaultAutoSync(pendingVaultSyncPrompt.vaultId, true);
                  void useNoteStore.getState().syncActiveManifests();
                  if (activeNoteId) selectNote(activeNoteId);
                }}
                className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
              >
                자동 동기화 켜기
              </button>
              <button
                type="button"
                onClick={() => {
                  setVaultAutoSync(pendingVaultSyncPrompt.vaultId, false);
                  setPendingVaultSyncPrompt(null);
                }}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                이 Vault는 로컬만 사용
              </button>
            </div>
          </div>
        )}

        {/* Conflict Banner */}
        {conflictMessage && (
          <div
            className="flex items-center justify-between border-b px-6 py-2 text-xs"
            style={{
              backgroundColor: 'var(--warning-bg)',
              color: 'var(--warning-fg)',
              borderColor: 'var(--warning-border)',
            }}
          >
            <span>{conflictMessage}</span>
            <button
              type="button"
              onClick={clearConflict}
              className="rounded px-2 py-0.5 font-medium underline underline-offset-2"
            >
              확인
            </button>
          </div>
        )}

        {/* Active View Content */}
        {viewMode === 'home' ? (
          <HomeView
            notes={notes}
            metadataRecords={metadataRecords}
            folders={folders}
            templates={allTemplates}
            getFolderConfig={(folderPath) => getFolderConfig(folderPath, vaultId)}
            onSelectNote={(id) => {
              void handleSelectNote(id, true);
            }}
            onSelectFolder={(folder) => {
              setSelectedFolder(folder);
              setViewMode('table');
            }}
            onCreateNote={() => {
              void (async () => {
                await flushPendingEditorSave();
                setViewMode('editor');
                await createNote('새 노트');
              })();
            }}
            onApplyTemplate={(tplId) => {
              setViewMode('editor');
              applyTemplateToNewNote(tplId);
            }}
            onOpenTemplateGallery={() => {
              setTemplateDraft(null);
              setTemplateGalleryOpen(true);
            }}
            onOpenQuickOpen={() => setQuickOpenVisible(true)}
            onOpenQuickCapture={() => setQuickCaptureOpen(true)}
            onOpenWebClipper={() => setWebClipperOpen(true)}
            onUpdateStatus={(id, status) => updateMetadata(id, { status })}
          />
        ) : viewMode === 'graph' ? (
          <GraphView
            notes={notes}
            activeNoteId={activeNoteId}
            onSelectNote={(id) => {
              void handleSelectNote(id, true);
            }}
            onCreateNoteFromGhost={async (title) => {
              await createNote(title);
              setViewMode('editor');
            }}
          />
        ) : viewMode === 'table' ? (
          <TableView
            records={filteredMetadata}
            selectedFolder={selectedFolder}
            onSelectNote={(id) => {
              void handleSelectNote(id, true);
            }}
            onUpdateMetadata={(id, patch) => updateMetadata(id, patch)}
            onCreateInFolder={() => {
              setViewMode('editor');
              createNote('새 항목');
            }}
          />
        ) : viewMode === 'kanban' ? (
          <KanbanView
            records={filteredMetadata}
            selectedFolder={selectedFolder}
            onSelectNote={(id) => {
              void handleSelectNote(id, true);
            }}
            onUpdateStatus={(id, status) => updateMetadata(id, { status })}
          />
        ) : viewMode === 'calendar' ? (
          <CalendarView
            records={filteredMetadata}
            onSelectNote={(id) => {
              void handleSelectNote(id, true);
            }}
            onCreateNoteForDate={(dueDate) => {
              setViewMode('editor');
              createNote(
                `일정 ${dueDate}`,
                `---\nstatus: "대기"\ndue_date: "${dueDate}"\n---\n# 일정 ${dueDate}\n\n`
              );
            }}
          />
        ) : activeNote ? (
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
                              .toggleNoteExcluded(
                                activeNote.id,
                                !isNoteExcluded(activeNote.id, vaultId)
                              );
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
                        onClick={() => void deleteNote(activeNote.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:border-[var(--danger-border)] hover:text-[var(--danger-fg)]"
                        title="휴지통으로 이동 (30일간 복원 가능)"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Editorial Page Title (Korean IME & Cmd+A Delete Safe) */}
              <input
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
                    flushTitleSave(titleDraft);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || isTitleComposingRef.current) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    flushTitleSave(titleDraft);
                    e.currentTarget.blur();
                  }
                }}
                className="mb-4 bg-transparent text-[32px] font-bold leading-tight tracking-[-0.025em] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
                placeholder="제목 없는 노트"
              />

              {/* Notion-Style Inline Property Bar */}
              {activeMeta && (
                <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-[var(--border-hairline)] py-2.5 text-xs">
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
                </div>
              )}

              {/* Rich Markdown Editor */}
              <NoteEditor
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
                    await flushPendingEditorSave();
                    await openOrCreateWikiLink(target);
                  })();
                }}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)] text-base font-bold text-white">
              L
            </div>
            <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
              LinkNote
            </h1>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
              {vaultReady
                ? 'Cmd+N 으로 새 노트를 만들거나 왼쪽 사이드바에서 노트를 선택하세요.'
                : '먼저 노트북의 로컬 Vault 폴더를 선택해 주세요.'}
            </p>
            {!vaultReady && (
              <button
                type="button"
                onClick={() => chooseVaultFolder()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
              >
                <FolderOpen className="h-4 w-4" />
                <span>Vault 폴더 선택</span>
              </button>
            )}
          </div>
        )}
      </main>

      {/* Right Backlinks Sidebar */}
      {activeNote && viewMode === 'editor' && rightPanelOpen && (
        <BacklinksPanel
          activeNote={activeNote}
          allNotes={notes}
          backlinks={backlinks}
          onSelectNote={(id) => {
            void handleSelectNote(id, true);
          }}
          onOpenOrCreateLink={(target) => {
            void (async () => {
              await flushPendingEditorSave();
              await openOrCreateWikiLink(target);
              setViewMode('editor');
            })();
          }}
          onLinkMention={(sourceId, matchedText, targetTitle) => {
            linkMentionInNote(sourceId, matchedText, targetTitle);
          }}
        />
      )}

      <QuickOpenModal
        open={quickOpenVisible}
        notes={notes}
        onClose={() => setQuickOpenVisible(false)}
        onSelectNote={(id) => {
          void handleSelectNote(id, true);
        }}
        onCreateNote={(title) => {
          void (async () => {
            await flushPendingEditorSave();
            await createNote(title);
            setViewMode('editor');
          })();
        }}
      />

      <FolderSyncModal
        folderPath={activeSyncFolderModal}
        notes={notes}
        activeNote={activeNote}
        onOpenAccount={() => setAccountOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenWebShare={activeNote ? () => setShareOpen(true) : undefined}
        onClose={() => openSyncModal(null)}
      />

      <SettingsModal
        open={settingsOpen}
        theme={theme}
        vaultPath={vaultPath}
        onToggleTheme={toggleTheme}
        onChooseVault={() => void chooseVaultFolder()}
        onOpenAccount={() => setAccountOpen(true)}
        onClose={() => setSettingsOpen(false)}
      />

      <TemplateGalleryModal
        open={templateGalleryOpen}
        authorName={userName}
        initialDraft={templateDraft}
        onUseTemplate={(tplId) => {
          void (async () => {
            await flushPendingEditorSave();
            setViewMode('editor');
            await applyTemplateToNewNote(tplId);
          })();
        }}
        onClose={() => {
          setTemplateGalleryOpen(false);
          setTemplateDraft(null);
        }}
      />

      <WebClipperModal
        open={webClipperOpen}
        onClose={() => setWebClipperOpen(false)}
        onSaveClip={async (title, markdown) => {
          await flushPendingEditorSave();
          setViewMode('editor');
          await createNote(title, markdown, 'Inbox');
        }}
      />

      <QuickCaptureModal
        open={quickCaptureOpen}
        onClose={() => setQuickCaptureOpen(false)}
        onCapture={async (title, body, tags) => {
          await flushPendingEditorSave();
          const tagsYaml =
            tags.length > 0 ? `tags: [${tags.map((t) => `"${t}"`).join(', ')}]\n` : '';
          const md = `---\nstatus: "대기"\n${tagsYaml}---\n# ${title}\n\n${body}\n`;
          setViewMode('editor');
          await createNote(title, md, 'Inbox');
        }}
      />

      <SharePublishModal
        open={shareOpen}
        note={activeNote}
        onClose={() => setShareOpen(false)}
      />

      <AccountModal open={accountOpen} onClose={() => setAccountOpen(false)} />

      <ExportModal
        open={exportOpen}
        note={activeNote}
        onClose={() => setExportOpen(false)}
      />

      <TrashModal
        open={trashOpen}
        vaultId={vaultId ?? ''}
        onClose={() => setTrashOpen(false)}
        onRestore={async (item) => {
          await createNote(item.title, item.content, item.folderPath || null);
          setViewMode('editor');
        }}
      />

      <VersionHistoryModal
        open={historyOpen}
        vaultId={vaultId ?? ''}
        note={activeNote}
        onClose={() => setHistoryOpen(false)}
        onRestoreVersion={async (snap) => {
          if (!activeNote) return;
          await saveNoteContent(activeNote.id, snap.content, snap.title);
        }}
      />

      <GoogleDriveBackupModal
        open={backupOpen}
        vaultPath={vaultPath}
        notes={notes}
        onClose={() => setBackupOpen(false)}
        onRestoreBundle={async (bundle) => {
          let count = 0;
          for (const item of bundle.notes) {
            const folder = deriveFolderPath(item.filePath);
            await createNote(item.title, item.content, folder || null);
            count += 1;
          }
          return count;
        }}
      />
    </div>
  );
}
