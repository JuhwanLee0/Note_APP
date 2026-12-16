import { useState } from 'react';
import { Calendar, FileText, User } from 'lucide-react';
import {
  NOTE_STATUSES,
  type NoteMetadataRecord,
  type NoteStatus,
} from '../../features/database/frontmatterProps';

interface KanbanViewProps {
  records: NoteMetadataRecord[];
  selectedFolder: string | null;
  onSelectNote: (noteId: string) => void;
  onUpdateStatus: (noteId: string, status: NoteStatus) => void;
}

const COL_HEADER_STYLE: Record<NoteStatus, string> = {
  대기: 'border-zinc-700 text-zinc-300',
  진행중: 'border-amber-500/40 text-amber-300',
  완료: 'border-emerald-500/40 text-emerald-300',
};

export function KanbanView({
  records,
  selectedFolder,
  onSelectNote,
  onUpdateStatus,
}: KanbanViewProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverCol, setHoverCol] = useState<NoteStatus | null>(null);

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-6">
      <div className="mb-4">
        <h2 className="text-base font-semibold text-zinc-100">
          칸반 보드 · {selectedFolder ? selectedFolder : '전체 폴더'}
        </h2>
        <p className="text-xs text-zinc-400">
          카드를 드래그하면 해당 노트의 상태가 로컬 `.md` 또는 `Y.Doc`에 자동 반영됩니다.
        </p>
      </div>

      <div className="grid flex-1 grid-cols-3 gap-4 overflow-hidden">
        {NOTE_STATUSES.map((status) => {
          const colItems = records.filter((r) => r.status === status);
          const isOver = hoverCol === status;

          return (
            <div
              key={status}
              onDragOver={(e) => {
                e.preventDefault();
                setHoverCol(status);
              }}
              onDragLeave={() => setHoverCol(null)}
              onDrop={(e) => {
                e.preventDefault();
                setHoverCol(null);
                const id = e.dataTransfer.getData('text/plain') || draggingId;
                if (id) onUpdateStatus(id, status);
                setDraggingId(null);
              }}
              className={`flex flex-col overflow-hidden rounded-xl border bg-zinc-900/40 p-3 transition-colors ${
                isOver ? 'border-indigo-500 bg-indigo-500/5' : 'border-zinc-800/80'
              }`}
            >
              <div
                className={`mb-3 flex items-center justify-between border-b pb-2 text-xs font-semibold ${COL_HEADER_STYLE[status]}`}
              >
                <span>{status}</span>
                <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                  {colItems.length}
                </span>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
                {colItems.map((item) => (
                  <div
                    key={item.noteId}
                    draggable
                    onDragStart={(e) => {
                      setDraggingId(item.noteId);
                      e.dataTransfer.setData('text/plain', item.noteId);
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setHoverCol(null);
                    }}
                    className="cursor-grab rounded-lg border border-zinc-800 bg-zinc-900 p-3 shadow-xs transition-colors hover:border-indigo-500/40 active:cursor-grabbing"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectNote(item.noteId)}
                      className="flex w-full items-start gap-2 text-left text-xs font-medium text-zinc-100 hover:text-indigo-300"
                    >
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
                      <span className="line-clamp-2">{item.title}</span>
                    </button>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                      {item.dueDate && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {item.dueDate}
                        </span>
                      )}
                      {item.assignee && (
                        <span className="inline-flex items-center gap-1">
                          <User className="h-3 w-3" />
                          {item.assignee}
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center gap-1">
                      {NOTE_STATUSES.filter((s) => s !== status).map((next) => (
                        <button
                          key={next}
                          type="button"
                          onClick={() => onUpdateStatus(item.noteId, next)}
                          className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200"
                        >
                          → {next}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
