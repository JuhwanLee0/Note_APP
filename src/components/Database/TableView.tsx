import { useEffect, useState } from 'react';
import { FileText, Plus, X } from 'lucide-react';
import {
  NOTE_STATUSES,
  type NoteMetadataRecord,
  type NoteStatus,
} from '../../features/database/frontmatterProps';

interface TableViewProps {
  records: NoteMetadataRecord[];
  selectedFolder: string | null;
  onSelectNote: (noteId: string) => void;
  onUpdateMetadata: (
    noteId: string,
    patch: Partial<Pick<NoteMetadataRecord, 'status' | 'dueDate' | 'assignee' | 'tags'>>
  ) => void;
  onCreateInFolder: () => void;
}

const STATUS_BADGE: Record<NoteStatus, string> = {
  대기: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  진행중: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  완료: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
};

function AssigneeCell({
  value,
  onCommit,
}: {
  value: string | null;
  onCommit: (next: string | null) => void;
}) {
  const [draft, setDraft] = useState(value ?? '');

  useEffect(() => {
    setDraft(value ?? '');
  }, [value]);

  const commit = () => {
    const normalized = draft.trim() || null;
    if (normalized !== (value ?? null)) {
      onCommit(normalized);
    }
  };

  return (
    <div className="flex items-center gap-1">
      <input
        type="text"
        value={draft}
        placeholder="담당자 입력"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.currentTarget.blur();
          }
        }}
        className="w-28 rounded border border-transparent bg-transparent px-2 py-1 text-xs text-zinc-200 placeholder-zinc-600 hover:border-zinc-800 focus:border-indigo-500 focus:bg-zinc-900 focus:outline-none"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            setDraft('');
            onCommit(null);
          }}
          className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          title="담당자 삭제"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function TableView({
  records,
  selectedFolder,
  onSelectNote,
  onUpdateMetadata,
  onCreateInFolder,
}: TableViewProps) {
  return (
    <div className="flex-1 overflow-auto p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">
            표 뷰 (데이터베이스) · {selectedFolder ? selectedFolder : '전체 폴더'}
          </h2>
          <p className="text-xs text-zinc-400">
            별도 DB 설계 없이 `.md` 파일의 속성을 SQLite 캐시에서 0ms로 조회·수정합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateInFolder}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>새 항목</span>
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900/80 text-zinc-400">
              <th className="px-4 py-2.5 font-medium">제목</th>
              <th className="px-3 py-2.5 font-medium">폴더</th>
              <th className="px-3 py-2.5 font-medium">상태</th>
              <th className="px-3 py-2.5 font-medium">기한</th>
              <th className="px-3 py-2.5 font-medium">담당자</th>
              <th className="px-3 py-2.5 font-medium">태그</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {records.map((rec) => (
              <tr key={rec.noteId} className="hover:bg-zinc-900/70">
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => onSelectNote(rec.noteId)}
                    className="inline-flex items-center gap-2 font-medium text-zinc-100 hover:text-indigo-300"
                  >
                    <FileText className="h-3.5 w-3.5 text-indigo-400" />
                    <span>{rec.title}</span>
                  </button>
                </td>
                <td className="px-3 py-2.5 text-zinc-400">
                  {rec.folderPath || '(루트)'}
                </td>
                <td className="px-3 py-2.5">
                  <select
                    value={rec.status}
                    onChange={(e) =>
                      onUpdateMetadata(rec.noteId, {
                        status: e.target.value as NoteStatus,
                      })
                    }
                    className={`rounded-md border px-2 py-1 text-xs focus:outline-none ${
                      STATUS_BADGE[rec.status]
                    }`}
                  >
                    {NOTE_STATUSES.map((s) => (
                      <option key={s} value={s} className="bg-zinc-900 text-zinc-100">
                        {s}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={rec.dueDate ?? ''}
                      onChange={(e) =>
                        onUpdateMetadata(rec.noteId, {
                          dueDate: e.target.value || null,
                        })
                      }
                      className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
                    />
                    {rec.dueDate && (
                      <button
                        type="button"
                        onClick={() => onUpdateMetadata(rec.noteId, { dueDate: null })}
                        className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                        title="기한 삭제"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </td>
                <td className="px-3 py-2.5">
                  <AssigneeCell
                    value={rec.assignee}
                    onCommit={(assignee) => onUpdateMetadata(rec.noteId, { assignee })}
                  />
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {rec.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[11px] text-indigo-300"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
