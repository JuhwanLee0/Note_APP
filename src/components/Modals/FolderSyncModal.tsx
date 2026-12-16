import { useEffect, useState } from 'react';
import { AlertTriangle, Cloud, Lock, Users, X } from 'lucide-react';
import { planAttachmentSync } from '../../features/sync/attachmentSync';
import { useFolderSyncStore } from '../../features/sync/folderSyncStore';
import { vaultAdapter } from '../../lib/vaultAdapter';
import type { AttachmentRecord, FolderSyncMode, NoteDocument } from '../../types';

interface FolderSyncModalProps {
  folderPath: string | null;
  notes: NoteDocument[];
  onClose: () => void;
}

const MODE_OPTIONS: Array<{
  mode: FolderSyncMode;
  title: string;
  desc: string;
  Icon: typeof Lock;
}> = [
  {
    mode: 'local_only',
    title: '로컬 전용',
    desc: '이 노트북 디스크에만 저장합니다. 클라우드/네트워크로 절대 전송하지 않습니다.',
    Icon: Lock,
  },
  {
    mode: 'cloud_private',
    title: '내 클라우드 동기화',
    desc: 'Y.Doc 실시간 델타(WebSocket) + R2로 내 다른 기기와 즉시 동기화합니다.',
    Icon: Cloud,
  },
  {
    mode: 'cloud_shared',
    title: '선교회 공유 폴더',
    desc: '선교회 스페이스 팀원들과 실시간 공동 편집하고 참조 첨부파일만 R2에 공유합니다.',
    Icon: Users,
  },
];

export function FolderSyncModal({ folderPath, notes, onClose }: FolderSyncModalProps) {
  const {
    activeVaultId,
    serverUrl,
    authToken,
    defaultSpaceId,
    conflicts,
    folders: syncFoldersMap,
    getFolderConfig,
    setFolderSyncMode,
    setConnectionSettings,
    resolveConflict,
  } = useFolderSyncStore();
  void syncFoldersMap;

  const [attachments, setAttachments] = useState<AttachmentRecord[]>([]);
  const [spaceInput, setSpaceInput] = useState(defaultSpaceId);
  const [roleInput, setRoleInput] = useState<'reader' | 'editor' | 'admin'>('editor');

  const config = folderPath !== null ? getFolderConfig(folderPath, activeVaultId) : null;

  useEffect(() => {
    if (folderPath === null) return;
    const cfg = getFolderConfig(folderPath, activeVaultId);
    setSpaceInput(cfg.spaceId ?? defaultSpaceId);
    setRoleInput(cfg.role ?? 'editor');
    vaultAdapter.listAttachments(folderPath).then(setAttachments).catch(() => setAttachments([]));
  }, [activeVaultId, defaultSpaceId, folderPath, getFolderConfig]);

  if (folderPath === null || !config) return null;

  const folderNotes = notes.filter((n) => {
    const prefix = folderPath ? `${folderPath}/` : '';
    return prefix ? n.filePath.startsWith(prefix) : !n.filePath.includes('/');
  });

  const plannedAssets = planAttachmentSync(config, folderNotes, attachments);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-zinc-700/80 bg-zinc-900 p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              폴더 동기화 설정 · {folderPath || '(루트)'}
            </h2>
            <p className="text-xs text-zinc-400">
              선택한 폴더만 Yjs 실시간 델타와 R2 첨부파일로 동기화합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 space-y-2">
          {MODE_OPTIONS.map(({ mode, title, desc, Icon }) => {
            const active = config.syncMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() =>
                  setFolderSyncMode(folderPath, mode, {
                    spaceId: mode === 'local_only' ? null : spaceInput,
                    role: roleInput,
                  })
                }
                className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                  active
                    ? 'border-indigo-500 bg-indigo-500/15'
                    : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
                }`}
              >
                <Icon
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    active ? 'text-indigo-300' : 'text-zinc-400'
                  }`}
                />
                <div>
                  <div className="text-xs font-medium text-zinc-100">{title}</div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">{desc}</div>
                </div>
              </button>
            );
          })}
        </div>

        {config.syncMode !== 'local_only' && (
          <div className="mb-4 space-y-2.5 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 text-xs">
            <div className="font-medium text-zinc-200">클라우드 연결 설정 (Cloudflare Workers + R2)</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-zinc-400">Sync 서버 URL</span>
                <input
                  value={serverUrl}
                  onChange={(e) => setConnectionSettings({ serverUrl: e.target.value })}
                  className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-zinc-400">스페이스 ID</span>
                <input
                  value={spaceInput}
                  onChange={(e) => {
                    setSpaceInput(e.target.value);
                    setFolderSyncMode(folderPath, config.syncMode, {
                      spaceId: e.target.value,
                      role: roleInput,
                    });
                  }}
                  className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-zinc-400">
                  인증 토큰 (OS 키체인 보안 저장)
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  value={authToken}
                  placeholder="선택 입력 (로컬스토리지 미저장 · 일회성 WS 티켓 발급)"
                  onChange={(e) => setConnectionSettings({ authToken: e.target.value })}
                  className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 placeholder-zinc-600"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-zinc-400">권한</span>
                <select
                  value={roleInput}
                  onChange={(e) => {
                    const role = e.target.value as 'reader' | 'editor' | 'admin';
                    setRoleInput(role);
                    setFolderSyncMode(folderPath, config.syncMode, {
                      spaceId: spaceInput,
                      role,
                    });
                  }}
                  className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                >
                  <option value="editor">편집 가능 (editor)</option>
                  <option value="reader">읽기 전용 (reader)</option>
                  <option value="admin">관리자 (admin)</option>
                </select>
              </label>
            </div>
            <div className="text-[11px] text-zinc-400">
              전송 대상 첨부파일: 노트에서 참조 중인 {plannedAssets.length}건만 SHA-256 중복제거 후 R2 동기화
            </div>
          </div>
        )}

        {conflicts.length > 0 && (
          <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
            <div className="mb-1.5 flex items-center gap-1.5 font-medium text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>외부 수정 충돌 사본 ({conflicts.length})</span>
            </div>
            <div className="space-y-1">
              {conflicts.map((c) => (
                <div
                  key={c.conflictFilePath}
                  className="flex items-center justify-between text-[11px] text-amber-100"
                >
                  <span className="truncate">{c.conflictFilePath}</span>
                  <button
                    type="button"
                    onClick={() => resolveConflict(c.conflictFilePath)}
                    className="ml-2 shrink-0 rounded bg-amber-500/20 px-2 py-0.5 hover:bg-amber-500/30"
                  >
                    확인
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
