import { describe, expect, it } from 'vitest';
import { useFolderSyncStore } from '../features/sync/folderSyncStore';
import { syncManager } from '../features/sync/yjsBridge';
import { VaultMismatchError, vaultAdapter } from '../lib/vaultAdapter';
import { useNoteStore } from './noteStore';

describe('Critical regressions (01, 02, 04) in noteStore & vaultAdapter', () => {
  it('[Critical 01] repeated createNote("새 노트") never overwrites existing note content', async () => {
    await useNoteStore.getState().initVault('/tmp/critical-01-vault');

    const first = await useNoteStore
      .getState()
      .createNote('새 노트', '# 새 노트\n\n절대 유실되면 안 되는 첫 메모', 'Inbox');
    expect(first.filePath).toBe('Inbox/새 노트.md');

    const second = await useNoteStore.getState().createNote('새 노트', undefined, 'Inbox');
    const third = await useNoteStore.getState().createNote('새 노트', undefined, 'Inbox');

    expect(second.filePath).toBe('Inbox/새 노트 2.md');
    expect(third.filePath).toBe('Inbox/새 노트 3.md');

    const notes = useNoteStore.getState().notes;
    const reloadedFirst = notes.find((n) => n.id === first.id);
    expect(reloadedFirst?.content).toContain('절대 유실되면 안 되는 첫 메모');
  });

  it('[Critical 02] saving body and title edits preserves all existing frontmatter metadata', async () => {
    await useNoteStore.getState().initVault('/tmp/critical-02-vault');

    const initialRaw = `---
status: "진행중"
due_date: "2026-12-25"
assignee: "김간사"
tags: ["선교", "크리스마스"]
custom_field: "must-survive"
---
# 초기 제목

초기 본문`;

    const created = await useNoteStore
      .getState()
      .createNote('초기 제목', initialRaw, '사역');
    useNoteStore.getState().selectNote(created.id);

    // Body edit + title edit through normal editor flow
    await useNoteStore
      .getState()
      .updateActiveContent('# 변경된 제목\n\n새로 수정한 본문입니다.', '변경된 제목');

    const meta = useNoteStore
      .getState()
      .metadataRecords.find((m) => m.noteId === created.id);
    expect(meta).toBeDefined();
    expect(meta?.title).toBe('변경된 제목');
    expect(meta?.status).toBe('진행중');
    expect(meta?.dueDate).toBe('2026-12-25');
    expect(meta?.assignee).toBe('김간사');
    expect(meta?.tags).toEqual(['선교', '크리스마스']);
  });

  it('[Critical 04] switching vaults tears down sync sessions and blocks stale vault writes', async () => {
    useFolderSyncStore.getState().setFolderSyncMode('공유', 'cloud_shared', {
      spaceId: 'mission',
      role: 'editor',
    });

    await useNoteStore.getState().initVault('/tmp/critical-04-vault-A');
    const vaultAId = useNoteStore.getState().vaultId!;
    const noteA = await useNoteStore
      .getState()
      .createNote('회의록', '# 회의록\n\nVault A 원본', '공유');
    useNoteStore.getState().selectNote(noteA.id);

    const sessionA = syncManager.getSession(vaultAId, noteA.id);
    expect(sessionA).toBeDefined();
    expect(sessionA?.isDisposed).toBe(false);

    // Switch to Vault B
    await useNoteStore.getState().initVault('/tmp/critical-04-vault-B');
    const vaultBId = useNoteStore.getState().vaultId!;
    expect(vaultBId).not.toBe(vaultAId);

    // Old Vault A session must be immediately disposed
    expect(sessionA?.isDisposed).toBe(true);

    // Any delayed write carrying Vault A's vaultId MUST fail with VaultMismatchError
    await expect(
      vaultAdapter.createNote({
        vaultId: vaultAId,
        folderPath: '공유',
        title: '오염 노트',
        content: 'Vault A 콜백',
      })
    ).rejects.toBeInstanceOf(VaultMismatchError);

    expect(useNoteStore.getState().notes).toHaveLength(0);
  });
});
