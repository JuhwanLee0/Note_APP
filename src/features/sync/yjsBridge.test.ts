import { describe, expect, it } from 'vitest';
import {
  YjsNoteSession,
  buildWsUrl,
  decodeFrame,
  detectExternalDiskConflict,
  encodeFrame,
  TAG_SYNC_STEP1,
  TAG_UPDATE,
} from './yjsBridge';

describe('yjsBridge', () => {
  it('converges two offline/online peers via binary sync frames without losing edits', () => {
    const peerA = new YjsNoteSession('doc-1', '초기 기도제목\n');
    const peerB = new YjsNoteSession('doc-1');

    // Sync initial state A -> B
    const step1FromB = peerB.createStep1Frame();
    const step2FromA = peerA.handleRemoteFrame(step1FromB);
    expect(step2FromA).not.toBeNull();
    peerB.handleRemoteFrame(step2FromA!);
    expect(peerB.getContent()).toBe('초기 기도제목\n');

    // Offline edit on A and simultaneous metadata update on B
    const updateA = peerA.applyLocalContent('초기 기도제목\n- 전도팀 축복\n');
    const updateB = peerB.applyLocalMetadata({ status: '진행중', assignee: '김간사' });
    expect(updateA).not.toBeNull();
    expect(updateB).not.toBeNull();

    // Exchange frames when back online
    peerB.handleRemoteFrame(encodeFrame(TAG_UPDATE, updateA!));
    peerA.handleRemoteFrame(encodeFrame(TAG_UPDATE, updateB!));

    expect(peerB.getContent()).toBe('초기 기도제목\n- 전도팀 축복\n');
    expect(peerA.getMetadata()).toMatchObject({
      status: '진행중',
      assignee: '김간사',
    });

    const decoded = decodeFrame(encodeFrame(TAG_SYNC_STEP1, new Uint8Array([1, 2])));
    expect(decoded?.tag).toBe(TAG_SYNC_STEP1);
  });

  it('creates a conflict copy path instead of overwriting when disk hash diverged', () => {
    const noConflict = detectExternalDiskConflict({
      filePath: '선교회/회의.md',
      diskHash: 'abc',
      lastExportedHash: 'abc',
      diskContent: 'same',
    });
    expect(noConflict).toBeNull();

    const conflict = detectExternalDiskConflict({
      filePath: '선교회/회의.md',
      diskHash: 'external-edit',
      lastExportedHash: 'abc',
      diskContent: '외부 에디터 수정본',
      nowMs: 1700000000000,
    });
    expect(conflict).toEqual({
      conflictFilePath: '선교회/회의.conflict-1700000000000.md',
      diskContent: '외부 에디터 수정본',
    });
  });

  it('builds ws/wss URLs with query token for WebView WebSockets', () => {
    const url = buildWsUrl({
      serverUrl: 'https://sync.linknote.org/',
      spaceId: 'mission',
      folderId: '회의록',
      docId: 'doc-1',
      token: 'tok.123',
    });
    expect(url).toContain('wss://sync.linknote.org/spaces/mission/folders/');
    expect(url).toContain('token=tok.123');
  });
});
