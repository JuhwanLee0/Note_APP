import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FilePlus2,
  FileText,
  FolderOpen,
  Search,
  Sparkles,
} from 'lucide-react';
import { NoteEditor } from './components/Editor/NoteEditor';
import { QuickOpenModal } from './components/Modals/QuickOpenModal';
import { BacklinksPanel } from './components/Sidebar/BacklinksPanel';
import { useNoteStore } from './stores/noteStore';

export default function App() {
  const {
    vaultPath,
    notes,
    activeNoteId,
    templates,
    backlinks,
    isSaving,
    lastSavedAt,
    quickOpenVisible,
    initVault,
    selectNote,
    createNote,
    updateActiveContent,
    openOrCreateWikiLink,
    applyTemplateToNewNote,
    setQuickOpenVisible,
  } = useNoteStore();

  const [showTemplates, setShowTemplates] = useState(false);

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
        createNote('새 노트');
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
              onClick={() => setShowTemplates((v) => !v)}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-indigo-300"
              title="템플릿으로 새 노트"
            >
              <Sparkles className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => createNote('새 노트')}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="새 노트 (Cmd+N)"
            >
              <FilePlus2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mb-2 flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-xs text-zinc-400">
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className="truncate">{vaultPath}</span>
        </div>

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
                onClick={() => selectNote(n.id)}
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

      {/* Center Editor */}
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {activeNote ? (
          <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-10 py-8">
            <div className="mb-4 flex items-center justify-between text-xs text-zinc-500">
              <span className="truncate">{activeNote.filePath}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                {isSaving
                  ? '저장 중...'
                  : lastSavedAt
                  ? '로컬 저장됨'
                  : '준비됨'}
              </span>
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
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <h1 className="text-xl font-semibold text-zinc-200">LinkNote</h1>
            <p className="mt-2 text-sm text-zinc-400">
              Cmd+N 으로 새 노트를 만들거나 왼쪽에서 노트를 선택하세요.
            </p>
          </div>
        )}
      </main>

      {/* Right Backlinks Sidebar */}
      {activeNote && (
        <BacklinksPanel
          activeNote={activeNote}
          allNotes={notes}
          backlinks={backlinks}
          onSelectNote={selectNote}
          onOpenOrCreateLink={(target) => {
            openOrCreateWikiLink(target);
          }}
        />
      )}

      <QuickOpenModal
        open={quickOpenVisible}
        notes={notes}
        onClose={() => setQuickOpenVisible(false)}
        onSelectNote={selectNote}
        onCreateNote={(title) => {
          createNote(title);
        }}
      />
    </div>
  );
}
