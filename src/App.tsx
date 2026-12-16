import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileEdit,
  FilePlus2,
  FileText,
  FolderOpen,
  Network,
  Search,
  Sparkles,
} from 'lucide-react';
import { NoteEditor } from './components/Editor/NoteEditor';
import { GraphView } from './components/Graph/GraphView';
import { QuickOpenModal } from './components/Modals/QuickOpenModal';
import { BacklinksPanel } from './components/Sidebar/BacklinksPanel';
import { useNoteStore } from './stores/noteStore';

export default function App() {
  const {
    vaultPath,
    vaultReady,
    notes,
    activeNoteId,
    templates,
    backlinks,
    isSaving,
    lastSavedAt,
    conflictMessage,
    quickOpenVisible,
    initVault,
    chooseVaultFolder,
    clearConflict,
    selectNote,
    createNote,
    updateActiveContent,
    openOrCreateWikiLink,
    linkMentionInNote,
    applyTemplateToNewNote,
    setQuickOpenVisible,
  } = useNoteStore();

  const [showTemplates, setShowTemplates] = useState(false);
  const [viewMode, setViewMode] = useState<'editor' | 'graph'>('editor');

  useEffect(() => {
    initVault();
  }, [initVault]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickOpenVisible(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setViewMode('editor');
        createNote('새 노트');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setViewMode((m) => (m === 'editor' ? 'graph' : 'editor'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createNote, setQuickOpenVisible]);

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
              onClick={() => setViewMode((m) => (m === 'editor' ? 'graph' : 'editor'))}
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
                setViewMode('editor');
                createNote('새 노트');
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

        <div className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          노트 ({notes.length})
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto">
          {notes.map((n) => {
            const isActive = n.id === activeNoteId;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  selectNote(n.id);
                  setViewMode('editor');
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

      {/* Center Area: Editor or Graph View */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-zinc-800/70 bg-zinc-950 px-6 py-2 text-xs">
          <div className="flex items-center gap-1 rounded-lg bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('editor')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                viewMode === 'editor'
                  ? 'bg-zinc-800 font-medium text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <FileEdit className="h-3.5 w-3.5" />
              <span>에디터</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('graph')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                viewMode === 'graph'
                  ? 'bg-indigo-500/25 font-medium text-indigo-200'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              <span>그래프 뷰</span>
            </button>
          </div>

          <span className="flex items-center gap-1.5 text-zinc-500">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            {isSaving ? '저장 중...' : lastSavedAt ? '로컬 저장됨' : '준비됨'}
          </span>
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
        ) : activeNote ? (
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col px-10 py-7">
              <div className="mb-2 truncate text-xs text-zinc-500">
                {activeNote.filePath}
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
                onSaveMarkdown={(md) => updateActiveContent(md)}
                onClickWikiLink={(target) => {
                  openOrCreateWikiLink(target);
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
      {activeNote && (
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
    </div>
  );
}
