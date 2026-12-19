import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Cloud,
  ExternalLink,
  Lock,
  Share2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { deriveFolderPath } from '../../features/database/frontmatterProps';
import { planAttachmentSync } from '../../features/sync/attachmentSync';
import { normalizeFolderPath, useFolderSyncStore } from '../../features/sync/folderSyncStore';
import { vaultAdapter } from '../../lib/vaultAdapter';
import { useNoteStore } from '../../stores/noteStore';
import type { AttachmentRecord, NoteDocument } from '../../types';

interface FolderSyncModalProps {
  folderPath: string | null;
  notes: NoteDocument[];
  activeNote?: NoteDocument | null;
  onOpenAccount: () => void;
  onOpenSettings?: () => void;
  onOpenWebShare?: () => void;
  onClose: () => void;
}

export function FolderSyncModal({
  folderPath,
  notes,
  activeNote,
  onOpenAccount,
  onOpenSettings,
  onOpenWebShare,
  onClose,
}: FolderSyncModalProps) {
  const {
    activeVaultId,
    defaultSpaceId,
    userEmail,
    groups,
    conflicts,
    folders: syncFoldersMap,
    excludedNoteIds,
    folderGroupRoles: folderGroupRolesMap,
    vaultAutoSync,
    getFolderConfig,
    isNoteExcluded,
    getFolderGroupRoles,
    setFolderGroupRole,
    resolveConflict,
  } = useFolderSyncStore();
  void syncFoldersMap;
  void excludedNoteIds;
  void folderGroupRolesMap;
  void vaultAutoSync;

  const [attachments, setAttachments] = useState<AttachmentRecord[]>([]);
  const [spaceInput, setSpaceInput] = useState(defaultSpaceId);
  const [roleInput, setRoleInput] = useState<'reader' | 'editor' | 'admin'>('editor');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cloudCleanupStatus, setCloudCleanupStatus] = useState<
    'idle' | 'pending' | 'done' | 'failed'
  >('idle');
  const [noteCloudCleanupStatus, setNoteCloudCleanupStatus] = useState<
    'idle' | 'pending' | 'done' | 'failed'
  >('idle');

  const normFolder = folderPath !== null ? normalizeFolderPath(folderPath) : null;
  const config = normFolder !== null ? getFolderConfig(normFolder, activeVaultId) : null;

  useEffect(() => {
    if (normFolder === null) return;
    const cfg = getFolderConfig(normFolder, activeVaultId);
    setSpaceInput(cfg.spaceId ?? defaultSpaceId);
    setRoleInput(cfg.role ?? 'editor');
    setCloudCleanupStatus('idle');
    setNoteCloudCleanupStatus('idle');
    let cancelled = false;
    setAttachments([]);
    void vaultAdapter.listAttachments().then(items => {
      if (!cancelled) setAttachments(items);
    }).catch(() => {
      if (!cancelled) setAttachments([]);
    });
    return () => { cancelled = true; };
  }, [activeVaultId, defaultSpaceId, normFolder, getFolderConfig]);

  if (normFolder === null || !config) return null;

  const folderNotes = notes.filter((n) => {
    const nf = normalizeFolderPath(deriveFolderPath(n.filePath));
    return normFolder ? nf === normFolder || nf.startsWith(`${normFolder}/`) : nf === '';
  });

  const activeNoteInFolder =
    Boolean(activeNote) &&
    normalizeFolderPath(deriveFolderPath(activeNote!.filePath)) === normFolder;
  const activeNoteExcluded = activeNote
    ? isNoteExcluded(activeNote.id, activeVaultId)
    : false;

  const plannedAssets = planAttachmentSync(config, folderNotes.filter(note => {
    const cfg = getFolderConfig(deriveFolderPath(note.filePath), activeVaultId);
    return !isNoteExcluded(note.id, activeVaultId) && cfg.syncMode !== 'local_only' &&
      cfg.spaceId === config.spaceId;
  }), attachments);
  const groupRoles = getFolderGroupRoles(normFolder, activeVaultId);

  const isLoggedIn = Boolean(userEmail);
  const isExcluded = config.excluded === true;
  const isInheritedExclusion = Boolean(config.excludedByAncestor);
  const isTeamShared = config.syncMode === 'cloud_shared';

  const statusMeta = !isLoggedIn
    ? {
        Icon: Lock,
        iconClass: 'text-[var(--text-muted)]',
        title: '오프라인 로컬 보관 (비로그인)',
        subtitle: '이메일로 로그인하면 모든 폴더가 자동으로 기기 간 동기화됩니다.',
      }
    : isExcluded
    ? {
        Icon: Lock,
        iconClass: 'text-[var(--text-muted)]',
        title: '이 기기에만 보관 (동기화 제외됨)',
        subtitle: isInheritedExclusion
          ? `상위 폴더 '${config.excludedByAncestor}'가 제외되어 자동으로 로컬에만 보관됩니다.`
          : '이 폴더의 노트는 외부 서버로 전송되지 않고 내 기기에만 저장됩니다.',
      }
    : isTeamShared
    ? {
        Icon: Users,
        iconClass: 'text-[var(--accent)]',
        title: '팀 공유 중',
        subtitle: `공유 공간 ${config.spaceId ?? defaultSpaceId} · 그룹별 권한으로 실시간 협업`,
      }
    : {
        Icon: Cloud,
        iconClass: 'text-[var(--accent)]',
        title: '내 클라우드 자동 동기화 중',
        subtitle: `${userEmail} 계정 전용 공간에 자동 동기화 · 로컬 .md 원본 유지`,
      };

  const StatusIcon = statusMeta.Icon;

  return (
    <div
      style={{ backgroundColor: 'var(--scrim)' }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        style={{ boxShadow: 'var(--shadow-modal)' }}
        className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              폴더 설정 · {normFolder || '(루트)'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              노트 {folderNotes.length}개 · 참조 첨부파일 {plannedAssets.length}건
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 1. Single-Line Status Summary */}
        <div className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <StatusIcon className={`mt-0.5 h-4 w-4 shrink-0 ${statusMeta.iconClass}`} />
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  {statusMeta.title}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {statusMeta.subtitle}
                </p>
              </div>
            </div>
            {!isLoggedIn && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAccount();
                }}
                className="shrink-0 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
              >
                로그인
              </button>
            )}
          </div>
        </div>

        {/* 1.5 Current Note-Level Exclusion (when viewing a note in this folder) */}
        {activeNote && activeNoteInFolder && isLoggedIn && (
          <div className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Lock className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    이 노트만 동기화 제외 · {activeNote.title}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    폴더 전체가 아니라 지금 열린 이 파일 1개만 이 기기에 보관합니다.
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={activeNoteExcluded}
                disabled={isExcluded}
                onClick={() => {
                  setNoteCloudCleanupStatus('idle');
                  void useNoteStore
                    .getState()
                    .toggleNoteExcluded(activeNote.id, !activeNoteExcluded);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  activeNoteExcluded ? 'bg-[var(--text-primary)]' : 'bg-[var(--border-strong)]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    activeNoteExcluded ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            {activeNoteExcluded && !isExcluded && (
              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11px]">
                <span
                  className={
                    noteCloudCleanupStatus === 'failed'
                      ? 'text-[var(--danger-fg)]'
                      : 'text-[var(--text-muted)]'
                  }
                >
                  {noteCloudCleanupStatus === 'done'
                    ? '클라우드 사본 제거 요청 전송됨 (로컬 .md 유지)'
                    : noteCloudCleanupStatus === 'failed'
                    ? '요청 실패 · 연결 상태와 권한을 확인해 주세요'
                    : '이미 서버에 올라간 이 노트 사본도 제거할까요?'}
                </span>
                {noteCloudCleanupStatus !== 'done' && (
                  <button
                    type="button"
                    disabled={noteCloudCleanupStatus === 'pending'}
                    onClick={async () => {
                      setNoteCloudCleanupStatus('pending');
                      const { syncedToServer } = await useNoteStore
                        .getState()
                        .removeCloudCopyForNote(activeNote.id)
                        .catch(() => ({ syncedToServer: false }));
                      setNoteCloudCleanupStatus(syncedToServer ? 'done' : 'failed');
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 font-medium text-[var(--text-secondary)] hover:border-[var(--danger-border)] hover:text-[var(--danger-fg)] disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>
                      {noteCloudCleanupStatus === 'pending' ? '제거 중...' : '클라우드 사본 제거'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* 2. Primary Action: Team Sharing + Web Share Shortcut */}
        <div className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  팀과 공유하기
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  그룹별 읽기·편집 권한을 지정해 다른 사람과 실시간 협업합니다.
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isTeamShared}
              disabled={isExcluded}
              onClick={() => {
                if (!isLoggedIn) {
                  onClose();
                  onOpenAccount();
                  return;
                }
                void useNoteStore
                  .getState()
                  .toggleFolderTeamShare(normFolder, !isTeamShared, {
                    spaceId: spaceInput || defaultSpaceId,
                    role: roleInput,
                  });
              }}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isTeamShared ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
              }`}
              title={isExcluded ? '동기화 제외를 먼저 해제해 주세요' : '팀과 공유하기 토글'}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  isTeamShared ? 'translate-x-4.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {isExcluded && isLoggedIn && (
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              아래 고급 옵션에서 동기화 제외를 해제하면 팀 공유를 켤 수 있습니다.
            </p>
          )}

          {isTeamShared && (
            <div className="mt-3.5 border-t border-[var(--border-hairline)] pt-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  그룹별 접근 권한
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccount();
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  <span>초대 링크 관리</span>
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-1.5">
                {groups.map((grp) => {
                  const current = groupRoles[grp.id] ?? 'none';
                  return (
                    <div
                      key={grp.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3 py-1.5"
                    >
                      <span className="font-medium text-[var(--text-primary)]">{grp.name}</span>
                      <select
                        value={current}
                        onChange={(e) =>
                          setFolderGroupRole(
                            normFolder,
                            grp.id,
                            e.target.value as 'reader' | 'editor' | 'admin' | 'none'
                          )
                        }
                        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        <option value="none">접근 불가</option>
                        <option value="reader">읽기 전용</option>
                        <option value="editor">편집 가능</option>
                        <option value="admin">관리자</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeNoteInFolder && onOpenWebShare && (
            <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3">
              <span className="text-[11px] text-[var(--text-secondary)]">
                외부 열람용 읽기 전용 링크가 필요하신가요?
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWebShare();
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
              >
                <Share2 className="h-3 w-3 text-[var(--accent)]" />
                <span>웹 링크 발행</span>
              </button>
            </div>
          )}
        </div>

        {/* 3. Collapsible Advanced Option: Folder-Level Exclusion */}
        <div className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <span>고급 옵션 (이 폴더 동기화 제외)</span>
            {showAdvanced ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          {showAdvanced && (
            <div className="space-y-3 border-t border-[var(--border-hairline)] p-3.5 text-xs">
              {/* Folder Exclusion Toggle */}
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      이 폴더 동기화 제외 (이 기기에만 보관)
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {isInheritedExclusion
                        ? `상위 폴더 '${config.excludedByAncestor}'의 제외 설정을 상속 중입니다.`
                        : '민감한 개인 메모를 서버로 보내지 않고 이 기기의 .md 파일로만 보관합니다.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isExcluded}
                    disabled={isInheritedExclusion}
                    onClick={() => {
                      setCloudCleanupStatus('idle');
                      void useNoteStore
                        .getState()
                        .toggleFolderExcluded(normFolder, !isExcluded);
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      isExcluded ? 'bg-[var(--text-primary)]' : 'bg-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        isExcluded ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {isExcluded && !isInheritedExclusion && isLoggedIn && folderNotes.length > 0 && (
                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11px]">
                    <span
                      className={
                        cloudCleanupStatus === 'failed'
                          ? 'text-[var(--danger-fg)]'
                          : 'text-[var(--text-muted)]'
                      }
                    >
                      {cloudCleanupStatus === 'done'
                        ? '클라우드 사본 제거 요청 전송됨 (로컬 .md 유지)'
                        : cloudCleanupStatus === 'failed'
                        ? '요청 실패 · 연결 상태와 권한을 확인해 주세요'
                        : '이전에 클라우드에 올라간 사본도 제거할까요?'}
                    </span>
                    {cloudCleanupStatus !== 'done' && (
                      <button
                        type="button"
                        disabled={cloudCleanupStatus === 'pending'}
                        onClick={async () => {
                          setCloudCleanupStatus('pending');
                          const { syncedToServer } = await useNoteStore
                            .getState()
                            .removeCloudCopiesForFolder(normFolder)
                            .catch(() => ({ syncedToServer: false }));
                          setCloudCleanupStatus(syncedToServer ? 'done' : 'failed');
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 font-medium text-[var(--text-secondary)] hover:border-[var(--danger-border)] hover:text-[var(--danger-fg)] disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>
                          {cloudCleanupStatus === 'pending' ? '제거 중...' : '클라우드 사본 제거'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {onOpenSettings && (
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>동기화 서버 URL 및 인증 키 확인</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    설정 열기 →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Conflict Copies Warning (only if any) */}
        {conflicts.length > 0 && (
          <div
            style={{
              backgroundColor: 'var(--warning-bg)',
              color: 'var(--warning-fg)',
              borderColor: 'var(--warning-border)',
            }}
            className="mb-4 rounded-lg border p-3 text-xs"
          >
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>외부 수정 충돌 사본 ({conflicts.length})</span>
            </div>
            <div className="space-y-1">
              {conflicts.map((c) => (
                <div
                  key={c.conflictFilePath}
                  className="flex items-center justify-between text-[11px]"
                >
                  <span className="truncate font-mono">{c.conflictFilePath}</span>
                  <button
                    type="button"
                    onClick={() => resolveConflict(c.conflictFilePath)}
                    className="ml-2 shrink-0 rounded px-2 py-0.5 font-medium underline underline-offset-2"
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
            className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
          >
            완료
          </button>
        </div>
      </div>
    </div>
  );
}
