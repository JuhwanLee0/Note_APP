import { useState } from 'react';
import { Check, Copy, Share2, X } from 'lucide-react';
import { useFolderSyncStore } from '../../features/sync/folderSyncStore';
import type { NoteDocument } from '../../types';

interface SharePublishModalProps {
  open: boolean;
  note: NoteDocument | null;
  onClose: () => void;
}

export function SharePublishModal({ open, note, onClose }: SharePublishModalProps) {
  const { serverUrl, authToken, defaultSpaceId } = useFolderSyncStore();
  const [slug, setSlug] = useState('');
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!open || !note) return null;

  const publishToWorker = async () => {
    setError(null);
    const chosenSlug =
      slug.trim() || `${defaultSpaceId}-${note.id}`.replace(/[^a-zA-Z0-9_-]/g, '-');

    if (!authToken.trim()) {
      const localPreview = `${serverUrl.replace(/\/+$/, '')}/p/${chosenSlug}`;
      setPublishedUrl(localPreview);
      setError(
        '인증 토큰이 비어 있어 로컬 미리보기 URL만 생성했습니다. 실제 게시하려면 동기화 설정에서 토큰을 입력해 주세요.'
      );
      return;
    }

    setPublishing(true);
    try {
      const base = serverUrl.trim().replace(/\/+$/, '');
      const res = await fetch(
        `${base}/spaces/${encodeURIComponent(defaultSpaceId)}/publish`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            docId: note.id,
            slug: chosenSlug,
            title: note.title,
            markdown: note.content,
          }),
        }
      );
      if (!res.ok) throw new Error(`게시 실패 (${res.status})`);
      const data = (await res.json()) as { url: string };
      setPublishedUrl(`${base}${data.url}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '게시 중 오류가 발생했습니다.');
    } finally {
      setPublishing(false);
    }
  };

  const copyLink = async () => {
    if (!publishedUrl || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(publishedUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-zinc-700/80 bg-zinc-900 p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              읽기 전용 웹 공유 · {note.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-3 text-xs text-zinc-400">
          앱 설치 없이 외부 멤버나 성도들이 브라우저에서 바로 열람할 수 있는 읽기 전용 웹 페이지를 Cloudflare Workers에 발행합니다.
        </p>

        <label className="mb-3 block text-xs">
          <span className="text-zinc-400">페이지 슬러그 (영문/숫자/-/_)</span>
          <input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder={`${defaultSpaceId}-${note.id}`}
            className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
          />
        </label>

        {error && (
          <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            {error}
          </div>
        )}

        {publishedUrl && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            <span className="truncate">{publishedUrl}</span>
            <button
              type="button"
              onClick={() => void copyLink()}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 hover:bg-emerald-500/30"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? '복사됨' : '복사'}</span>
            </button>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            닫기
          </button>
          <button
            type="button"
            disabled={publishing}
            onClick={() => void publishToWorker()}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {publishing ? '게시 중...' : '웹 페이지 발행'}
          </button>
        </div>
      </div>
    </div>
  );
}
