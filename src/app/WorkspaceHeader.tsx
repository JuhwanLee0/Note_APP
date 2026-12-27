import {
  Calendar,
  Download,
  FileEdit,
  History,
  Kanban,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Share2,
  Sun,
  Table2,
  Users,
  WifiOff,
} from 'lucide-react';
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { deriveFolderPath } from '../features/database/frontmatterProps';
import { useFolderSyncStore } from '../features/sync/folderSyncStore';
import { useNoteStore } from '../stores/noteStore';
import type { Navigation } from './useNavigation';
export function WorkspaceHeader({ navigation }: { navigation: Navigation }) {
  const {
    theme,
    toggleTheme,
    isOnline,
    switchViewMode,
    setLeftSidebarOpen,
    rightPanelOpen,
    setRightPanelOpen,
    viewMode,
    setShareOpen,
    setAccountOpen,
    setHistoryOpen,
    setExportOpen,
  } = navigation;
  const {
    vaultId,
    notes,
    selectedFolder,
    activeNoteId,
    isSaving,
    lastSavedAt,
    conflictMessage,
    clearConflict,
    selectNote,
  } = useNoteStore(
    useShallow((s) => ({
      vaultId: s.vaultId,
      notes: s.notes,
      selectedFolder: s.selectedFolder,
      activeNoteId: s.activeNoteId,
      isSaving: s.isSaving,
      lastSavedAt: s.lastSavedAt,
      conflictMessage: s.conflictMessage,
      clearConflict: s.clearConflict,
      selectNote: s.selectNote,
    })),
  );
  const {
    syncFolders,
    excludedNoteIds,
    syncStatus,
    conflicts,
    userEmail,
    pendingVaultSyncPrompt,
    getExcludedFolderPaths,
    getExcludedNoteCount,
    setVaultAutoSync,
    setPendingVaultSyncPrompt,
    openSyncModal,
  } = useFolderSyncStore(
    useShallow((s) => ({
      syncFolders: s.folders,
      excludedNoteIds: s.excludedNoteIds,
      syncStatus: s.syncStatus,
      conflicts: s.conflicts,
      userEmail: s.userEmail,
      pendingVaultSyncPrompt: s.pendingVaultSyncPrompt,
      getExcludedFolderPaths: s.getExcludedFolderPaths,
      getExcludedNoteCount: s.getExcludedNoteCount,
      setVaultAutoSync: s.setVaultAutoSync,
      setPendingVaultSyncPrompt: s.setPendingVaultSyncPrompt,
      openSyncModal: s.openSyncModal,
    })),
  );
  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;
  const excludedItemCount = useMemo(() => {
    if (!vaultId || !userEmail) return 0;
    return getExcludedFolderPaths(vaultId).length + getExcludedNoteCount(vaultId);
  }, [
    excludedNoteIds,
    getExcludedFolderPaths,
    getExcludedNoteCount,
    syncFolders,
    userEmail,
    vaultId,
  ]);

  const activeFolderPath = activeNote ? deriveFolderPath(activeNote.filePath) : '';
  const targetSyncFolder = activeNote ? activeFolderPath : (selectedFolder ?? '');
  return (
    <>
      {' '}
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
                  {activeNote ? activeNote.title : (selectedFolder ?? '전체 노트')}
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

          <button
            type="button"
            onClick={() => openSyncModal(targetSyncFolder)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--accent-soft)] px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-subtle)]"
            title={`팀 공유 설정 · ${targetSyncFolder || '(루트)'}`}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            팀 공유
          </button>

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
            새 Vault(
            <strong className="text-[var(--text-primary)]">
              {pendingVaultSyncPrompt.vaultPath}
            </strong>
            )를 열었습니다. 내 클라우드({userEmail})와 자동 동기화할까요?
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
    </>
  );
}
