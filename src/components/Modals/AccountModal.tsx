import { useState } from 'react';
import { Check, Copy, Link2, LogOut, Plus, UserCheck, Users, X } from 'lucide-react';
import {
  EmailVerificationRequiredError,
  useFolderSyncStore,
} from '../../features/sync/folderSyncStore';
import { useTemplateStore } from '../../features/templates/templateStore';
import { useNoteStore } from '../../stores/noteStore';

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
}

export function AccountModal({ open, onClose }: AccountModalProps) {
  const {
    userEmail,
    userName,
    personalSpaceId,
    groups,
    invites,
    quickLogin,
    requestLoginCode,
    verifyLoginCode,
    createGroup,
    createInviteLink,
    joinInviteCode,
  } = useFolderSyncStore();

  const [emailInput, setEmailInput] = useState(userEmail ?? '');
  const [nameInput, setNameInput] = useState(userName ?? '');
  const [newGroupName, setNewGroupName] = useState('');
  const [inviteGroupId, setInviteGroupId] = useState<string>(groups[0]?.id ?? '');
  const [inviteRole, setInviteRole] = useState<'reader' | 'editor'>('reader');
  const [joinCode, setJoinCode] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const anonymousTemplateCount = useTemplateStore((s) => s.getAnonymousTemplateCount());
  const adoptAnonymousTemplates = useTemplateStore(
    (s) => s.adoptAnonymousTemplatesIntoActiveAccount
  );

  if (!open) return null;

  const handleRequestOtp = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const challenge = await requestLoginCode(emailInput);
      setChallengeToken(challenge.challengeToken);
      if (challenge.devCode) {
        setOtpInput(challenge.devCode);
        setFeedback(`개발 환경 인증 코드(${challenge.devCode})가 자동 입력되었습니다. 확인을 눌러 로그인하세요.`);
      } else {
        setFeedback('이메일로 발송된 6자리 인증 코드를 입력해 주세요.');
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '인증 코드 요청에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!challengeToken) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await verifyLoginCode({
        email: emailInput,
        code: otpInput,
        challengeToken,
        displayName: nameInput,
      });
      setChallengeToken(null);
      setOtpInput('');
      void useNoteStore.getState().syncActiveManifests();
      const activeId = useNoteStore.getState().activeNoteId;
      if (activeId) useNoteStore.getState().selectNote(activeId);
      setFeedback(
        `이메일 인증 완료! 개인 클라우드(${res.personalSpaceId})와 자동 동기화됩니다.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '인증 코드 확인에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await quickLogin(emailInput, nameInput);
      void useNoteStore.getState().syncActiveManifests();
      const activeId = useNoteStore.getState().activeNoteId;
      if (activeId) useNoteStore.getState().selectNote(activeId);
      const switchedNotice =
        res.previousVaultEmail &&
        res.previousVaultEmail !== emailInput.trim().toLowerCase()
          ? ' (현재 Vault의 로컬 노트가 새 계정 개인 클라우드에 자동 동기화됩니다.)'
          : '';
      setFeedback(
        res.mode === 'server'
          ? `로그인 완료! 모든 폴더가 개인 클라우드(${res.personalSpaceId})와 자동 동기화됩니다.${switchedNotice}`
          : `계정 등록 완료! 오프라인 저장 후 온라인 연결 시 자동 동기화됩니다.${switchedNotice}`
      );
    } catch (err) {
      if (err instanceof EmailVerificationRequiredError) {
        // Production server requires 6-digit OTP verification -> seamlessly start OTP flow
        try {
          const challenge = await requestLoginCode(emailInput);
          setChallengeToken(challenge.challengeToken);
          setFeedback('보안을 위해 이메일로 발송된 6자리 인증 코드를 입력해 주세요.');
        } catch (otpErr) {
          setFeedback(otpErr instanceof Error ? otpErr.message : err.message);
        }
      } else {
        setFeedback(err instanceof Error ? err.message : '로그인에 실패했습니다.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInvite = async (url: string, code: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(null), 2000);
    }
  };

  return (
    <div
      style={{ backgroundColor: 'var(--scrim)' }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        style={{ boxShadow: 'var(--shadow-modal)' }}
        className="max-h-[86vh] w-full max-w-xl overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              계정 · 개인 클라우드 · 팀 그룹 초대
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 1. One-Click Account Login */}
        <section className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-4">
          <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
            1. 원클릭 로그인 (개인 클라우드 자동 생성)
          </div>
          {userEmail ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  {userName} ({userEmail})
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                  개인 공간: {personalSpaceId} · OS 키체인 보호됨
                </div>
                {anonymousTemplateCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const count = adoptAnonymousTemplates();
                      setFeedback(`비로그인 상태에서 만든 템플릿 ${count}개를 현재 계정으로 가져왔습니다.`);
                    }}
                    className="mt-1.5 text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    비로그인 로컬 템플릿 {anonymousTemplateCount}개를 이 계정으로 가져오기 →
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  void useNoteStore.getState().handleSyncLogout();
                  setFeedback('로그아웃되었습니다. 이제 완전 오프라인 모드로 동작합니다.');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>로그아웃</span>
              </button>
            </div>
          ) : (
            <>
              <p className="mb-2.5 text-[11px] text-[var(--text-secondary)]">
                이메일만 입력하면 내 모든 노트가 로컬 .md로 저장되면서 동시에 내 모든 기기에 자동 동기화됩니다.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="이메일 주소 (예: user@example.com)"
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="표시 이름 (선택)"
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLogin()}
                  className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {busy ? '연결 중...' : '이메일로 바로 시작'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRequestOtp()}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  인증 코드로 로그인
                </button>
              </div>
              {challengeToken && (
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="6자리 인증 코드"
                    className="w-36 rounded-lg border border-[var(--accent)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy || otpInput.trim().length < 6}
                    onClick={() => void handleVerifyOtp()}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    코드 확인
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* 2. Team Groups & Bulk Invite Links */}
        <section className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Users className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>2. 그룹 관리 & 단톡방 초대 링크 (100명+ 일괄 관리)</span>
          </div>
          <p className="mb-3 text-[11px] text-[var(--text-secondary)]">
            인원을 한 명씩 등록하지 않고, 그룹별 초대 링크 1개를 단톡방에 올리면 클릭만으로 자동 합류합니다.
          </p>

          {/* Create Group */}
          <div className="mb-3 flex gap-2">
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="새 그룹 이름 (예: 기획팀, 디자인팀)"
              className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newGroupName.trim()) return;
                const grp = await createGroup(newGroupName);
                setInviteGroupId(grp.id);
                setNewGroupName('');
                setFeedback(`'${grp.name}' 그룹을 만들었습니다.`);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>그룹 추가</span>
            </button>
          </div>

          {/* Generate Invite Link */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <select
              value={inviteGroupId}
              onChange={(e) => setInviteGroupId(e.target.value)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as 'reader' | 'editor')}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="reader">읽기 전용 초대</option>
              <option value="editor">편집 가능 초대</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                const inv = await createInviteLink({
                  groupId: inviteGroupId || null,
                  role: inviteRole,
                });
                await handleCopyInvite(inv.url, inv.code);
                setFeedback('초대 링크가 생성되고 클립보드에 복사되었습니다.');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>초대 링크 만들기</span>
            </button>
          </div>

          {invites.length > 0 && (
            <div className="space-y-1.5">
              {invites.slice(0, 4).map((inv) => (
                <div
                  key={inv.code}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[11px]"
                >
                  <div className="min-w-0 flex-1 truncate">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {inv.groupName ?? '전체'}
                    </span>{' '}
                    <span className="text-[var(--text-muted)]">
                      ({inv.role === 'reader' ? '읽기 전용' : '편집 가능'}) ·
                    </span>{' '}
                    <span className="font-mono text-[var(--accent)]">{inv.url}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite(inv.url, inv.code)}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]"
                  >
                    {copiedCode === inv.code ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedCode === inv.code ? '복사됨' : '복사'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3. Join via Invite Link */}
        <section className="mb-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-4">
          <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
            3. 받은 초대 링크로 합류하기
          </div>
          <div className="flex gap-2">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="초대 링크 또는 코드 붙여넣기"
              className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await joinInviteCode(joinCode);
                  void useNoteStore.getState().syncActiveManifests();
                  const activeId = useNoteStore.getState().activeNoteId;
                  if (activeId) useNoteStore.getState().selectNote(activeId);
                  setJoinCode('');
                  setFeedback(
                    `공유 공간(${res.spaceId})에 '${
                      res.role === 'reader' ? '읽기 전용' : '편집 가능'
                    }' 권한으로 합류했습니다.`
                  );
                } catch (err) {
                  setFeedback(err instanceof Error ? err.message : '합류에 실패했습니다.');
                }
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              합류하기
            </button>
          </div>
        </section>

        {feedback && (
          <div className="mb-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">
            {feedback}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            완료
          </button>
        </div>
      </div>
    </div>
  );
}
