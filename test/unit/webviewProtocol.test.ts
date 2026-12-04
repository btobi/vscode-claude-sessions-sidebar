import { describe, it, expect, vi } from 'vitest';
import { parseWebviewMessage, dispatchWebviewMessage, keyHints, type WebviewActions } from '../../src/webview/protocol';

const U1 = '11111111-2222-3333-4444-555555555555';
const U2 = 'AAAAAAAA-bbbb-cccc-dddd-eeeeeeeeeeee';

describe('parseWebviewMessage', () => {
  it('accepts every webview→extension message', () => {
    for (const t of ['open', 'markDone', 'restore', 'toggleSubagents'] as const) {
      expect(parseWebviewMessage({ type: t, sessionId: U1 })).toEqual({ type: t, sessionId: U1 });
    }
    for (const t of ['toggleDoneSection', 'toggleStaleSection', 'install', 'openDocs', 'nextWaiting', 'ready'] as const) {
      expect(parseWebviewMessage({ type: t })).toEqual({ type: t });
    }
  });

  it('rejects malformed messages', () => {
    expect(parseWebviewMessage(null)).toBeUndefined();
    expect(parseWebviewMessage('open')).toBeUndefined();
    expect(parseWebviewMessage({ type: 'open' })).toBeUndefined();
    expect(parseWebviewMessage({ type: 'open', sessionId: '' })).toBeUndefined();
    expect(parseWebviewMessage({ type: 'markDone', sessionId: 42 })).toBeUndefined();
    expect(parseWebviewMessage({ type: 'rm -rf' })).toBeUndefined();
  });

  it('accepts only UUID session ids (case-insensitive)', () => {
    expect(parseWebviewMessage({ type: 'markDone', sessionId: U2 })).toEqual({ type: 'markDone', sessionId: U2 });
    for (const bad of ['abc', '__proto__', 'constructor', `${U1}x`, ` ${U1}`, `${U1}\n`, U1.replace(/-/g, ''), 'g'.repeat(8) + U1.slice(8), 'a'.repeat(10_000)]) {
      expect(parseWebviewMessage({ type: 'markDone', sessionId: bad })).toBeUndefined();
      expect(parseWebviewMessage({ type: 'toggleSubagents', sessionId: bad })).toBeUndefined();
    }
  });

  it('drops extra fields', () => {
    expect(parseWebviewMessage({ type: 'install', url: 'https://evil' })).toEqual({ type: 'install' });
    expect(parseWebviewMessage({ type: 'restore', sessionId: U1, x: 1 })).toEqual({ type: 'restore', sessionId: U1 });
  });
});

describe('dispatchWebviewMessage', () => {
  const actions = (): WebviewActions => ({
    open: vi.fn(), markDone: vi.fn(), restore: vi.fn(), toggleSubagents: vi.fn(),
    toggleDoneSection: vi.fn(), toggleStaleSection: vi.fn(), install: vi.fn(), openDocs: vi.fn(), nextWaiting: vi.fn(), ready: vi.fn(),
  });

  it('routes each message to its action', async () => {
    const a = actions();
    await dispatchWebviewMessage({ type: 'markDone', sessionId: U1 }, a);
    await dispatchWebviewMessage({ type: 'toggleDoneSection' }, a);
    await dispatchWebviewMessage({ type: 'open', sessionId: U2 }, a);
    await dispatchWebviewMessage({ type: 'install' }, a);
    await dispatchWebviewMessage({ type: 'nextWaiting' }, a);
    expect(a.markDone).toHaveBeenCalledWith(U1);
    expect(a.toggleDoneSection).toHaveBeenCalledOnce();
    await dispatchWebviewMessage({ type: 'toggleStaleSection' }, a);
    expect(a.toggleStaleSection).toHaveBeenCalledOnce();
    expect(a.open).toHaveBeenCalledWith(U2);
    expect(a.install).toHaveBeenCalledOnce();
    expect(a.nextWaiting).toHaveBeenCalledOnce();
    expect(a.restore).not.toHaveBeenCalled();
  });

  it('ignores invalid input and returns false', async () => {
    const a = actions();
    expect(await dispatchWebviewMessage({ type: 'nope' }, a)).toBe(false);
    expect(await dispatchWebviewMessage({ type: 'markDone', sessionId: '__proto__' }, a)).toBe(false);
    expect(a.markDone).not.toHaveBeenCalled();
    expect(await dispatchWebviewMessage({ type: 'ready' }, a)).toBe(true);
    expect(a.ready).toHaveBeenCalledOnce();
  });
});

describe('keyHints', () => {
  it('uses mac glyphs on darwin and Ctrl+Alt+Shift elsewhere', () => {
    expect(keyHints('darwin')).toEqual({ next: '⌃⌥⌘↓', nextWaiting: '⌃⌥⌘W', markDone: '⌃⌥⌘D' });
    expect(keyHints('linux')).toEqual({ next: 'Ctrl+Alt+Shift+N', nextWaiting: 'Ctrl+Alt+Shift+W', markDone: 'Ctrl+Alt+Shift+D' });
    expect(keyHints('win32').markDone).toBe('Ctrl+Alt+Shift+D');
  });
});
