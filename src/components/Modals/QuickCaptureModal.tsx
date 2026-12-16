import { useEffect, useRef, useState } from 'react';
import { Zap, X } from 'lucide-react';

interface QuickCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (title: string, body: string, tags: string[]) => Promise<void>;
}

export function QuickCaptureModal({ open, onClose, onCapture }: QuickCaptureModalProps) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setBody('');
      setTagsRaw('');
      window.setTimeout(() => bodyRef.current?.focus(), 20);
    }
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    if (!body.trim() && !title.trim()) return;
    const tags = tagsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
      2,
      '0'
    )}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(
      2,
      '0'
    )}${String(now.getMinutes()).padStart(2, '0')}`;
    const finalTitle = title.trim() || `빠른메모-${stamp}`;
    await onCapture(finalTitle, body.trim(), tags);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-24 backdrop-blur-xs"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-zinc-700/80 bg-zinc-900 p-4 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <Zap className="h-4 w-4" />
            <span>빠른 메모 (Cmd+Shift+N → Inbox/)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="제목 (비워두면 날짜/시간으로 자동 생성)"
          className="mb-2 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-amber-500 focus:outline-none"
        />

        <textarea
          ref={bodyRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void submit();
            } else if (e.key === 'Escape') {
              onClose();
            }
          }}
          rows={5}
          placeholder="생각이나 기도제목, 회의 메모를 1초 만에 적으세요... (Cmd+Enter 저장)"
          className="mb-2 w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-amber-500 focus:outline-none"
        />

        <input
          value={tagsRaw}
          onChange={(e) => setTagsRaw(e.target.value)}
          placeholder="태그 (쉼표 구분, 예: 기도, 아이디어)"
          className="mb-3 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-600 focus:border-amber-500 focus:outline-none"
        />

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            취소
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
          >
            Inbox에 저장
          </button>
        </div>
      </div>
    </div>
  );
}
