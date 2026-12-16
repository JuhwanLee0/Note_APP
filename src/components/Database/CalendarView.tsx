import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { NoteMetadataRecord } from '../../features/database/frontmatterProps';

interface CalendarViewProps {
  records: NoteMetadataRecord[];
  onSelectNote: (noteId: string) => void;
  onCreateNoteForDate: (dueDate: string) => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function CalendarView({
  records,
  onSelectNote,
  onCreateNoteForDate,
}: CalendarViewProps) {
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth()); // 0-indexed

  const byDate = useMemo(() => {
    const map = new Map<string, NoteMetadataRecord[]>();
    for (const rec of records) {
      if (!rec.dueDate) continue;
      const list = map.get(rec.dueDate) ?? [];
      list.push(rec);
      map.set(rec.dueDate, list);
    }
    return map;
  }, [records]);

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstDay; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const prevMonth = () => {
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else {
      setMonth((m) => m + 1);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-auto p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">
            캘린더 뷰 · {year}년 {month + 1}월
          </h2>
          <p className="text-xs text-zinc-400">
            노트의 `due_date` 속성을 기준으로 사역·기도 일정을 표시합니다.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={prevMonth}
            className="rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setYear(today.getFullYear());
              setMonth(today.getMonth());
            }}
            className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            오늘
          </button>
          <button
            type="button"
            onClick={nextMonth}
            className="rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 border-l border-t border-zinc-800 bg-zinc-900/30">
        {['일', '월', '화', '수', '목', '금', '토'].map((w) => (
          <div
            key={w}
            className="border-b border-r border-zinc-800 bg-zinc-900/80 px-2 py-1.5 text-center text-[11px] font-medium text-zinc-400"
          >
            {w}
          </div>
        ))}

        {cells.map((day, idx) => {
          if (day === null) {
            return (
              <div
                key={`empty-${idx}`}
                className="min-h-24 border-b border-r border-zinc-800 bg-zinc-950/40"
              />
            );
          }

          const dateStr = `${year}-${pad2(month + 1)}-${pad2(day)}`;
          const items = byDate.get(dateStr) ?? [];

          return (
            <div
              key={dateStr}
              className="group flex min-h-24 flex-col border-b border-r border-zinc-800 p-1.5 hover:bg-zinc-900/50"
            >
              <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
                <span>{day}</span>
                <button
                  type="button"
                  onClick={() => onCreateNoteForDate(dateStr)}
                  className="rounded p-0.5 opacity-0 hover:bg-zinc-800 hover:text-indigo-300 group-hover:opacity-100"
                  title={`${dateStr} 새 노트`}
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-1">
                {items.map((rec) => (
                  <button
                    key={rec.noteId}
                    type="button"
                    onClick={() => onSelectNote(rec.noteId)}
                    className="block w-full truncate rounded bg-indigo-500/20 px-1.5 py-0.5 text-left text-[11px] text-indigo-200 hover:bg-indigo-500/35"
                  >
                    {rec.title}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
