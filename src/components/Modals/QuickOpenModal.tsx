import { useEffect, useRef, useState } from 'react';
import { FilePlus2, FileText, Search, X } from 'lucide-react';
import { vaultAdapter } from '../../lib/vaultAdapter';
import type { NoteDocument, SearchResult } from '../../types';

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 150;

interface QuickOpenModalProps {
  open: boolean;
  notes: NoteDocument[];
  onClose: () => void;
  onSelectNote: (noteId: string) => void;
  onCreateNote: (title: string) => void;
}

export function QuickOpenModal({
  open,
  notes,
  onClose,
  onSelectNote,
  onCreateNote,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setHasMore(false);
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const reqId = ++requestIdRef.current;

    if (!query.trim()) {
      setResults(
        notes.slice(0, 8).map((n) => ({
          noteId: n.id,
          title: n.title,
          filePath: n.filePath,
          snippet: n.content.slice(0, 72).replace(/\s+/g, ' '),
          rank: 1,
        }))
      );
      setHasMore(false);
      setSelectedIndex(0);
      return;
    }

    const timer = window.setTimeout(() => {
      void vaultAdapter
        .searchNotes(query, notes, { limit: PAGE_SIZE + 1, offset: 0 })
        .then((found) => {
          if (requestIdRef.current !== reqId) return;
          setHasMore(found.length > PAGE_SIZE);
          setResults(found.slice(0, PAGE_SIZE));
          setSelectedIndex(0);
        });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, query, notes]);

  const loadMore = async () => {
    if (!query.trim() || !hasMore) return;
    const reqId = requestIdRef.current;
    const nextOffset = results.length;
    const found = await vaultAdapter.searchNotes(query, notes, {
      limit: PAGE_SIZE + 1,
      offset: nextOffset,
    });
    if (requestIdRef.current !== reqId) return;
    setHasMore(found.length > PAGE_SIZE);
    setResults((prev) => [...prev, ...found.slice(0, PAGE_SIZE)]);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-24 backdrop-blur-xs"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-zinc-700/80 bg-zinc-900 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-zinc-800 px-4 py-3">
          <Search className="h-4 w-4 text-zinc-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const picked = results[selectedIndex];
                if (picked) {
                  onSelectNote(picked.noteId);
                  onClose();
                } else if (query.trim()) {
                  onCreateNote(query.trim());
                  onClose();
                }
              }
            }}
            placeholder="노트 제목이나 본문 검색... (Enter로 열기 / 새 노트 생성)"
            className="flex-1 bg-transparent text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {results.map((item, idx) => (
            <button
              key={item.noteId}
              type="button"
              onClick={() => {
                onSelectNote(item.noteId);
                onClose();
              }}
              className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                idx === selectedIndex ? 'bg-indigo-500/20 text-zinc-100' : 'hover:bg-zinc-800/80'
              }`}
            >
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-zinc-100">
                  {item.title}
                </div>
                <div className="truncate text-xs text-zinc-400">{item.snippet}</div>
              </div>
              <span className="shrink-0 text-[11px] text-zinc-500">{item.filePath}</span>
            </button>
          ))}

          {hasMore && (
            <button
              type="button"
              onClick={() => void loadMore()}
              className="mt-1 w-full rounded-lg border border-zinc-800 py-1.5 text-center text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            >
              더 보기
            </button>
          )}

          {query.trim() && (
            <button
              type="button"
              onClick={() => {
                onCreateNote(query.trim());
                onClose();
              }}
              className="mt-1 flex w-full items-center gap-2 rounded-lg border border-dashed border-zinc-700 px-3 py-2 text-left text-xs text-indigo-300 hover:border-indigo-500/50 hover:bg-indigo-500/10"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>&quot;{query.trim()}&quot; 새 노트로 만들기</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
