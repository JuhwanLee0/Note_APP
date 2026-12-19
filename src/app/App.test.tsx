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
