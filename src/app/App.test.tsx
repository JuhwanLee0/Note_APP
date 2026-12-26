// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import App from '../App';
import { useNoteStore } from '../stores/noteStore';

it('L01 L03 keeps shortcuts, modal focus and sidebar toggling across the split shell', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const original = useNoteStore.getState();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const initVault = vi.fn(async () => undefined);
  useNoteStore.setState({ initVault, notes: [], activeNoteId: null });
  const key = (key: string) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true }));
    });
  try {
    await act(async () => root.render(<App />));
    expect(initVault).toHaveBeenCalledTimes(1);
    expect(host.querySelector('aside')).toBeTruthy();
    key('\\');
    expect(host.querySelector('aside')).toBeNull();
    key('\\');
    expect(host.querySelector('aside')).toBeTruthy();
    key('k');
    expect(host.querySelector('[role=dialog]')).toBeTruthy();
    expect(document.activeElement).toBe(host.querySelector('[role=dialog] input'));
    act(() => useNoteStore.setState({ isSaving: true }));
    expect(host.textContent).toContain('저장 중');
    expect(initVault).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    useNoteStore.setState({ quickOpenVisible: false });
    key('k');
    expect(useNoteStore.getState().quickOpenVisible).toBe(false);
  } finally {
    if (host.firstChild) act(() => root.unmount());
    host.remove();
    useNoteStore.setState(original);
    vi.unstubAllGlobals();
  }
});

it('opens signup from an invite link and confirms the prefilled code after Google verification', async () => {
  const { useFolderSyncStore } = await import('../features/sync/folderSyncStore');
  const original = useNoteStore.getState();
  const originalSync = useFolderSyncStore.getState();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const code = '1234567890abcdef';
  const proof = { server: 'https://test.invalid', email: 'test@gmail.com', signupToken: 'proof', verifiedAt: Date.now() };
  const googleLogin = vi.fn().mockResolvedValueOnce(proof).mockResolvedValueOnce(undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useNoteStore.setState({ initVault: vi.fn(), syncActiveManifests: vi.fn(), activeNoteId: null });
  useFolderSyncStore.setState({ googleLogin, userEmail: null, authToken: '' });
  history.replaceState({}, '', '/#signup=' + code);
  try {
    await act(async () => root.render(<App />));
    expect(location.hash).toBe('');
    expect(host.querySelector<HTMLInputElement>('input[placeholder*="16자리"]')?.value).toBe(code);
    const click = async (label: string) => {
      const button = [...host.querySelectorAll('button')].find(b => b.textContent === label);
      expect(button).toBeTruthy();
      await act(async () => button!.click());
    };
    await click('Google 계정으로 계속하기');
    await click('초대 코드로 가입 완료');
    expect(googleLogin).toHaveBeenLastCalledWith({ pending: proof, code });
  } finally {
    act(() => root.unmount());
    host.remove();
    history.replaceState({}, '', '/');
    useNoteStore.setState(original);
    useFolderSyncStore.setState(originalSync);
    vi.unstubAllGlobals();
  }
});
