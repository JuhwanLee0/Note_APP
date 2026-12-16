import { useCallback, useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Calendar,
  CheckCircle2,
  Cloud,
  FileEdit,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Kanban,
  Lock,
  Network,
  Pencil,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Table2,
  Users,
  Zap,
} from 'lucide-react';
import { CalendarView } from './components/Database/CalendarView';
import { KanbanView } from './components/Database/KanbanView';
import { TableView } from './components/Database/TableView';
import { NoteEditor } from './components/Editor/NoteEditor';
import { GraphView } from './components/Graph/GraphView';
import { FolderSyncModal } from './components/Modals/FolderSyncModal';
import { QuickCaptureModal } from './components/Modals/QuickCaptureModal';
import { QuickOpenModal } from './components/Modals/QuickOpenModal';
import { SharePublishModal } from './components/Modals/SharePublishModal';
import { WebClipperModal } from './components/Modals/WebClipperModal';
import { BacklinksPanel } from './components/Sidebar/BacklinksPanel';
import { deriveFolderPath } from './features/database/frontmatterProps';
import { useFolderSyncStore } from './features/sync/folderSyncStore';
import { isTauriEnv } from './lib/vaultAdapter';
import {
  flushPendingEditorSave,
  registerEditorFlusher,
  useNoteStore,
} from './stores/noteStore';

type ViewMode = 'editor' | 'table' | 'kanban' | 'calendar' | 'graph';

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
    templates,
    backlinks,
    isSaving,
    lastSavedAt,
    conflictMessage,
    quickOpenVisible,
    initVault,
    refreshChangedPaths,
    chooseVaultFolder,
    setSelectedFolder,
    clearConflict,
    selectNote,
    createNote,
    saveNoteContent,
    updateActiveContent,
    updateMetadata,
    renameActiveNote,
    openOrCreateWikiLink,
    linkMentionInNote,
    applyTemplateToNewNote,
    setQuickOpenVisible,
  } = useNoteStore();

  const [showTemplates, setShowTemplates] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('editor');
  const [webClipperOpen, setWebClipperOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [renameFeedback, setRenameFeedback] = useState<string | null>(null);
  const {
    folders: syncFolders,
    syncStatus,
    activeSyncFolderModal,
    getFolderConfig,
    openSyncModal,
  } = useFolderSyncStore();
  void syncFolders;

  const switchViewMode = useCallback(async (nextMode: ViewMode) => {
    await flushPendingEditorSave();
    setViewMode(nextMode);
  }, []);

  const handleSelectNote = useCallback(
    async (noteId: string, openEditor = false) => {
      await flushPendingEditorSave();
      selectNote(noteId);
      if (openEditor) setViewMode('editor');
    },
    [selectNote]
  );

  useEffect(() => {
    initVault();
  }, [initVault]);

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
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickOpenVisible(true);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setQuickCaptureOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void (async () => {
          await flushPendingEditorSave();
          setViewMode('editor');
          await createNote('새 노트');
        })();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        void switchViewMode(viewMode === 'graph' ? 'editor' : 'graph');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createNote, setQuickOpenVisible, switchViewMode, viewMode]);

  const filteredNotes = useMemo(() => {
    if (!selectedFolder) return notes;
    return notes.filter((n) => deriveFolderPath(n.filePath) === selectedFolder);
  }, [notes, selectedFolder]);

  const filteredMetadata = useMemo(() => {
    if (!selectedFolder) return metadataRecords;
    return metadataRecords.filter((m) => m.folderPath === selectedFolder);
  }, [metadataRecords, selectedFolder]);

  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Left Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-900/60 p-3">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm font-semibold tracking-tight text-zinc-100">
            LinkNote
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setQuickCaptureOpen(true)}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-amber-300"
              title="빠른 메모 (Cmd+Shift+N)"
            >
              <Zap className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setWebClipperOpen(true)}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-sky-300"
              title="웹 클리퍼"
            >
              <Globe className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void switchViewMode(viewMode === 'graph' ? 'editor' : 'graph')}
              className={`rounded p-1.5 transition-colors ${
                viewMode === 'graph'
                  ? 'bg-indigo-500/20 text-indigo-300'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100'
              }`}
              title="그래프 뷰 전환 (Cmd+G)"
            >
              <Network className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-indigo-300"
              title="템플릿으로 새 노트"
            >
              <Sparkles className="h-4 w-4" />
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
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="새 노트 (Cmd+N)"
            >
              <FilePlus2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => chooseVaultFolder()}
          className="mb-2 flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-left text-xs text-zinc-300 hover:border-indigo-500/40 hover:bg-zinc-800"
          title="로컬 Vault 폴더 변경"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
          <span className="truncate">{vaultPath}</span>
        </button>

        <button
          type="button"
          onClick={() => setQuickOpenVisible(true)}
          className="mb-3 flex items-center justify-between rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            <span>빠른 검색</span>
          </span>
          <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
            ⌘K
          </kbd>
        </button>

        {showTemplates && (
          <div className="mb-3 rounded-lg border border-indigo-500/30 bg-zinc-900 p-2">
            <div className="mb-1.5 text-[11px] font-medium text-indigo-300">
              템플릿으로 새 노트 만들기
            </div>
            <div className="space-y-1">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setViewMode('editor');
                    applyTemplateToNewNote(tpl.id);
                    setShowTemplates(false);
                  }}
                  className="w-full rounded px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  {tpl.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Folders */}
        {folders.length > 0 && (
          <div className="mb-3">
            <div className="mb-1 px-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              폴더
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => setSelectedFolder(null)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs ${
                  selectedFolder === null
                    ? 'bg-zinc-800 font-medium text-zinc-100'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                }`}
              >
                <Folder className="h-3.5 w-3.5 shrink-0" />
                <span>전체 노트</span>
              </button>
              {folders.map((folder) => {
                const syncCfg = getFolderConfig(folder, vaultId);
                const SyncIcon =
                  syncCfg.syncMode === 'cloud_shared'
                    ? Users
                    : syncCfg.syncMode === 'cloud_private'
                    ? Cloud
                    : Lock;
                return (
                  <div key={folder} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedFolder(folder)}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-xs ${
                        selectedFolder === folder
                          ? 'bg-indigo-500/20 font-medium text-indigo-200'
                          : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                      }`}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0 text-indigo-400/80" />
                      <span className="truncate">{folder}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openSyncModal(folder)}
                      className={`rounded p-1 hover:bg-zinc-800 ${
                        syncCfg.syncMode === 'local_only'
                          ? 'text-zinc-500 hover:text-zinc-200'
                          : 'text-indigo-400'
                      }`}
                      title="폴더 동기화 설정"
                    >
                      <SyncIcon className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          노트 ({filteredNotes.length})
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto">
          {filteredNotes.map((n) => {
            const isActive = n.id === activeNoteId;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  void handleSelectNote(n.id, true);
                }}
                className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                  isActive
                    ? 'bg-indigo-500/20 font-medium text-indigo-200'
                    : 'text-zinc-300 hover:bg-zinc-800/70'
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
                <span className="truncate">{n.title}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Center Area */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-zinc-800/70 bg-zinc-950 px-6 py-2 text-xs">
          <div className="flex items-center gap-1 rounded-lg bg-zinc-900 p-0.5">
            {(
              [
                ['editor', '에디터', FileEdit],
                ['table', '표', Table2],
                ['kanban', '칸반', Kanban],
                ['calendar', '캘린더', Calendar],
                ['graph', '그래프', Network],
              ] as const
            ).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                onClick={() => void switchViewMode(mode)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                  viewMode === mode
                    ? 'bg-indigo-500/25 font-medium text-indigo-200'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-zinc-500">
            {activeNote && (
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-emerald-300 hover:border-emerald-500/40"
                title="읽기 전용 웹 페이지 발행"
              >
                <Share2 className="h-3 w-3" />
                <span>웹 공유</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSyncModal(selectedFolder ?? (folders[0] ?? ''))}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:border-indigo-500/40"
              title="폴더 동기화 및 공유 설정"
            >
              <Settings2 className="h-3 w-3 text-indigo-400" />
              <span>
                {syncStatus === 'synced'
                  ? '실시간 동기화됨'
                  : syncStatus === 'conflict'
                  ? '충돌 확인 필요'
                  : '동기화 설정'}
              </span>
            </button>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              {isSaving ? '저장 중...' : lastSavedAt ? '로컬 저장됨' : '준비됨'}
            </span>
          </div>
        </div>

        {conflictMessage && (
          <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 text-xs text-amber-200">
            <span>{conflictMessage}</span>
            <button
              type="button"
              onClick={clearConflict}
              className="rounded bg-amber-500/20 px-2 py-0.5 hover:bg-amber-500/30"
            >
              확인
            </button>
          </div>
        )}

        {viewMode === 'graph' ? (
          <GraphView
            notes={notes}
            activeNoteId={activeNoteId}
            onSelectNote={(id) => {
              selectNote(id);
              setViewMode('editor');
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
              selectNote(id);
              setViewMode('editor');
            }}
            onUpdateMetadata={(id, patch) => updateMetadata(id, patch)}
            onCreateInFolder={() => {
              setViewMode('editor');
              createNote('새 사역 항목');
            }}
          />
        ) : viewMode === 'kanban' ? (
          <KanbanView
            records={filteredMetadata}
            selectedFolder={selectedFolder}
            onSelectNote={(id) => {
              selectNote(id);
              setViewMode('editor');
            }}
            onUpdateStatus={(id, status) => updateMetadata(id, { status })}
          />
        ) : viewMode === 'calendar' ? (
          <CalendarView
            records={filteredMetadata}
            onSelectNote={(id) => {
              selectNote(id);
              setViewMode('editor');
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
            <div className="mx-auto flex w-full max-w-3xl flex-col px-10 py-7">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs text-zinc-500">
                <span className="truncate">{activeNote.filePath}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {renameFeedback && (
                    <span className="text-[11px] text-indigo-300">{renameFeedback}</span>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const next = window.prompt('새 노트 제목 (백링크가 자동 갱신됩니다)', activeNote.title);
                      if (!next || next.trim() === activeNote.title) return;
                      const updatedCount = await renameActiveNote(next.trim());
                      setRenameFeedback(`이름 변경됨 · 백링크 ${updatedCount}건 자동 갱신`);
                      window.setTimeout(() => setRenameFeedback(null), 3500);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
                    title="파일명 변경 및 모든 [[위키링크]] 자동 갱신"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>이름 변경</span>
                  </button>
                </div>
              </div>

              <input
                value={activeNote.title}
                onChange={(e) => updateActiveContent(activeNote.content, e.target.value)}
                className="mb-4 bg-transparent text-3xl font-bold tracking-tight text-zinc-100 placeholder-zinc-600 focus:outline-none"
                placeholder="노트 제목"
              />

              <NoteEditor
                note={activeNote}
                allNotes={notes}
                templates={templates}
                onSaveMarkdown={(md, noteId) => saveNoteContent(noteId, md)}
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
            <h1 className="text-xl font-semibold text-zinc-200">LinkNote</h1>
            <p className="mt-2 text-sm text-zinc-400">
              {vaultReady
                ? 'Cmd+N 으로 새 노트를 만들거나 왼쪽에서 노트를 선택하세요.'
                : '먼저 노트북의 로컬 Vault 폴더를 선택해 주세요.'}
            </p>
            {!vaultReady && (
              <button
                type="button"
                onClick={() => chooseVaultFolder()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
              >
                <FolderOpen className="h-4 w-4" />
                <span>Vault 폴더 선택</span>
              </button>
            )}
          </div>
        )}
      </main>

      {/* Right Backlinks Sidebar */}
      {activeNote && viewMode === 'editor' && (
        <BacklinksPanel
          activeNote={activeNote}
          allNotes={notes}
          backlinks={backlinks}
          onSelectNote={(id) => {
            selectNote(id);
            setViewMode('editor');
          }}
          onOpenOrCreateLink={(target) => {
            openOrCreateWikiLink(target);
            setViewMode('editor');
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
          selectNote(id);
          setViewMode('editor');
        }}
        onCreateNote={(title) => {
          createNote(title);
          setViewMode('editor');
        }}
      />

      <FolderSyncModal
        folderPath={activeSyncFolderModal}
        notes={notes}
        onClose={() => openSyncModal(null)}
      />

      <WebClipperModal
        open={webClipperOpen}
        onClose={() => setWebClipperOpen(false)}
        onSaveClip={async (title, markdown) => {
          setViewMode('editor');
          await createNote(title, markdown, 'Inbox');
        }}
      />

      <QuickCaptureModal
        open={quickCaptureOpen}
        onClose={() => setQuickCaptureOpen(false)}
        onCapture={async (title, body, tags) => {
          const tagsYaml = tags.length > 0 ? `tags: [${tags.map((t) => `"${t}"`).join(', ')}]\n` : '';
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
    </div>
  );
}
