import { useTemplateStore } from '../features/templates/templateStore';
import {
  Folder,
  FolderOpen,
  Globe,
  HardDrive,
  Home,
  LayoutTemplate,
  Lock,
  Plus,
  Search,
  Settings2,
  Trash2,
  UserCheck,
  Users,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { SwipeableNoteItem } from '../components/Sidebar/SwipeableNoteItem';
import { deriveFolderPath } from '../features/database/frontmatterProps';
import { useTrashAndHistoryStore } from '../features/history/trashAndHistoryStore';
import { useFolderSyncStore } from '../features/sync/folderSyncStore';
import { isTauriEnv } from '../lib/vaultAdapter';
import { useNoteStore } from '../stores/noteStore';
import type { Navigation } from './useNavigation';
export function Sidebar({ navigation }: { navigation: Navigation }) {
  const {
    handleSelectNote,
    flushBeforeTransition,
    switchViewMode,
    setLeftSidebarOpen,
    setTemplateGalleryOpen,
    setTemplateDraft,
    viewMode,
    setViewMode,
    setWebClipperOpen,
    setQuickCaptureOpen,
    setAccountOpen,
    setTrashOpen,
    setBackupOpen,
    setSettingsOpen,
  } = navigation;
  const {
    vaultId,
    vaultPath,
    notes,
    folders,
    selectedFolder,
    activeNoteId,
    chooseVaultFolder,
    createFolder,
    moveNoteToFolder,
    setSelectedFolder,
    createNote,
    deleteNote,
    setQuickOpenVisible,
  } = useNoteStore(
    useShallow((s) => ({
      vaultId: s.vaultId,
      vaultPath: s.vaultPath,
      notes: s.notes,
      folders: s.folders,
      selectedFolder: s.selectedFolder,
      activeNoteId: s.activeNoteId,
      chooseVaultFolder: s.chooseVaultFolder,
      createFolder: s.createFolder,
      moveNoteToFolder: s.moveNoteToFolder,
      setSelectedFolder: s.setSelectedFolder,
      createNote: s.createNote,
      deleteNote: s.deleteNote,
      setQuickOpenVisible: s.setQuickOpenVisible,
    })),
  );
  const { userEmail, userName, getFolderConfig, isNoteExcluded, openSyncModal } =
    useFolderSyncStore(
      useShallow((s) => ({
        userEmail: s.userEmail,
        userName: s.userName,
        getFolderConfig: s.getFolderConfig,
        isNoteExcluded: s.isNoteExcluded,
        openSyncModal: s.openSyncModal,
      })),
    );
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
        a.id.localeCompare(b.id),
    );
  }, [notes, selectedFolder]);

  const templateCount = useTemplateStore((s) => s.getAllTemplates().length);
  const vaultTrashCount = useTrashAndHistoryStore((s) =>
    vaultId ? s.getVaultTrash(vaultId).length : 0,
  );
  useFolderSyncStore(
    useShallow((s) => [s.folders, s.excludedNoteIds, s.vaultAutoSync, s.personalSpaceId]),
  );
  return (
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
              if (!(await flushBeforeTransition())) return;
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
          <span className="text-[11px] text-[var(--text-muted)]">{templateCount}</span>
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
              getFolderConfig(noteFolder, vaultId).excluded === true),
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
  );
}
