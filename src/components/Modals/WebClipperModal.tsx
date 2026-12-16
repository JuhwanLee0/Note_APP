import { useState } from 'react';
import { Globe, X } from 'lucide-react';
import { extractArticleFromHtml } from '../../features/clipper/htmlToMarkdown';
import { vaultAdapter } from '../../lib/vaultAdapter';

interface WebClipperModalProps {
  open: boolean;
  onClose: () => void;
  onSaveClip: (title: string, markdown: string) => Promise<void>;
}

export function WebClipperModal({ open, onClose, onSaveClip }: WebClipperModalProps) {
  const [url, setUrl] = useState('');
  const [rawHtml, setRawHtml] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; markdown: string } | null>(null);

  if (!open) return null;

  const handleFetch = async () => {
    setError(null);
    if (!url.trim() && !rawHtml.trim()) {
      setError('웹 URL을 입력하거나 HTML/본문을 붙여넣어 주세요.');
      return;
    }

    if (rawHtml.trim()) {
      setPreview(extractArticleFromHtml(rawHtml, url.trim() || undefined));
      return;
    }

    setLoading(true);
    try {
      const html = await vaultAdapter.fetchUrlHtml(url.trim());
      setPreview(extractArticleFromHtml(html, url.trim()));
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (브라우저 CORS 환경에서는 아래 HTML 붙여넣기를 사용하세요)`
          : '가져오기에 실패했습니다.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!preview) return;
    await onSaveClip(preview.title, preview.markdown);
    setUrl('');
    setRawHtml('');
    setPreview(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-zinc-700/80 bg-zinc-900 p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              웹 클리퍼 (Inbox로 자동 마크다운 저장)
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

        <div className="mb-3 flex gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://... 웹페이지 URL 입력"
            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleFetch()}
            className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {loading ? '추출 중...' : '본문 추출'}
          </button>
        </div>

        <textarea
          value={rawHtml}
          onChange={(e) => setRawHtml(e.target.value)}
          rows={3}
          placeholder="(선택) 브라우저 모드에서 CORS로 차단될 경우 HTML 또는 기사 내용을 직접 붙여넣으세요."
          className="mb-3 w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-200 placeholder-zinc-600 focus:border-sky-500 focus:outline-none"
        />

        {error && (
          <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            {error}
          </div>
        )}

        {preview && (
          <div className="mb-4 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="mb-1 text-xs font-semibold text-indigo-300">
              추출 제목: {preview.title}
            </div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-[11px] text-zinc-300">
              {preview.markdown}
            </pre>
          </div>
        )}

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
            disabled={!preview}
            onClick={() => void handleSave()}
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            Inbox에 저장
          </button>
        </div>
      </div>
    </div>
  );
}
