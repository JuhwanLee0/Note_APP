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
      style={{ backgroundColor: 'var(--scrim)' }}
      className="fixed inset-0 z-50 flex items-start justify-center pt-24"
      onMouseDown={onClose}
    >
      <div
        style={{ boxShadow: 'var(--shadow-modal)' }}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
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
            placeholder="노트 제목이나 본문 검색..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {results.map((item, idx) => (
            <button
              key={item.noteId}
              type="button"
              onMouseEnter={() => setSelectedIndex(idx)}
              onClick={() => {
                onSelectNote(item.noteId);
                onClose();
              }}
              className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                idx === selectedIndex
                  ? 'bg-[var(--bg-active)]'
                  : 'hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <FileText
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  idx === selectedIndex ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                  {item.title}
                </div>
                <div className="truncate text-xs text-[var(--text-secondary)]">
                  {item.snippet}
                </div>
              </div>
              <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                {item.filePath}
              </span>
            </button>
          ))}

          {hasMore && (
            <button
              type="button"
              onClick={() => void loadMore()}
              className="mt-1 w-full rounded-lg border border-[var(--border-hairline)] py-1.5 text-center text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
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
              className="mt-1 flex w-full items-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-2 text-left text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)]"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>&quot;{query.trim()}&quot; 새 노트로 만들기</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <span>↑↓ 이동 · ↵ 열기</span>
          <span>ESC 닫기</span>
        </div>
      </div>
    </div>
  );
}
