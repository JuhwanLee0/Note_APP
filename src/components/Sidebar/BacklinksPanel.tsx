import { ArrowUpRight, Link2 } from 'lucide-react';
import {
  extractWikiLinks,
  resolveNoteByTarget,
  type BacklinkWithContext,
} from '../../features/links/wikiLinkParser';
import type { NoteDocument } from '../../types';

interface BacklinksPanelProps {
  activeNote: NoteDocument;
  allNotes: NoteDocument[];
  backlinks: BacklinkWithContext[];
  onSelectNote: (noteId: string) => void;
  onOpenOrCreateLink: (targetText: string) => void;
}

export function BacklinksPanel({
  activeNote,
  allNotes,
  backlinks,
  onSelectNote,
  onOpenOrCreateLink,
}: BacklinksPanelProps) {
  const outgoingLinks = extractWikiLinks(activeNote.content);

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-zinc-800/80 bg-zinc-900/40 p-4 overflow-y-auto">
      <div className="mb-4 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
        <Link2 className="h-3.5 w-3.5 text-indigo-400" />
        <span>연결된 노트</span>
      </div>

      <section className="mb-6">
        <h3 className="mb-2 text-xs font-medium text-zinc-300">
          이 노트를 참조함 ({backlinks.length})
        </h3>
        {backlinks.length === 0 ? (
          <p className="rounded-lg border border-zinc-800/70 bg-zinc-900/50 p-3 text-xs text-zinc-500">
            아직 이 노트를 연결한 다른 노트가 없습니다.
          </p>
        ) : (
          <div className="space-y-2">
            {backlinks.map((item) => (
              <button
                key={`${item.sourceNoteId}-${item.position}`}
                type="button"
                onClick={() => onSelectNote(item.sourceNoteId)}
                className="w-full rounded-lg border border-zinc-800/80 bg-zinc-900/70 p-2.5 text-left transition-colors hover:border-indigo-500/40 hover:bg-zinc-800/80"
              >
                <div className="truncate text-xs font-medium text-indigo-300">
                  {item.sourceTitle}
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
                  {item.snippet}
                </p>
              </button>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-xs font-medium text-zinc-300">
          이 노트에서 나가는 링크 ({outgoingLinks.length})
        </h3>
        {outgoingLinks.length === 0 ? (
          <p className="rounded-lg border border-zinc-800/70 bg-zinc-900/50 p-3 text-xs text-zinc-500">
            에디터에 <code className="text-indigo-300">[[제목]]</code>을 입력해 연결해 보세요.
          </p>
        ) : (
          <div className="space-y-1.5">
            {outgoingLinks.map((link) => {
              const target = resolveNoteByTarget(allNotes, link.targetText);
              return (
                <button
                  key={`${link.position}-${link.targetText}`}
                  type="button"
                  onClick={() => onOpenOrCreateLink(link.targetText)}
                  className="flex w-full items-center justify-between rounded-md border border-zinc-800/60 bg-zinc-900/40 px-2.5 py-1.5 text-left text-xs hover:border-zinc-700 hover:bg-zinc-800"
                >
                  <span className="truncate text-zinc-200">{link.displayText}</span>
                  <span className="ml-2 flex shrink-0 items-center gap-1 text-[10px] text-zinc-400">
                    {target ? '열기' : '새 노트'}
                    <ArrowUpRight className="h-3 w-3" />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </aside>
  );
}
