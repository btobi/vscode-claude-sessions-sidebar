import { describe, expect, it, vi } from 'vitest';
import { Switcher, matchTabToSession, TabSessions, type SwitcherDeps } from '../../src/switcher';

const SID = '11111111-2222-3333-4444-555555555555';

function deps(over: Partial<SwitcherDeps> = {}): SwitcherDeps {
  return {
    transcriptOf: () => `/p/${SID}.jsonl`,
    exists: () => true,
    hasClaudeExtension: () => true,
    exec: vi.fn(async () => undefined),
    openExternal: vi.fn(async () => true),
    uriScheme: 'vscode',
    notify: vi.fn(),
    forget: vi.fn(),
    ...over,
  };
}

describe('Switcher.open', () => {
  it('invalid id rejected', async () => {
    const d = deps();
    expect(await new Switcher(d).open('../../etc')).toBe('invalid');
    expect(d.exec).not.toHaveBeenCalled();
  });

  it('missing transcript rejected with a message', async () => {
    const d = deps({ exists: () => false });
    expect(await new Switcher(d).open(SID)).toBe('invalid');
    expect(d.notify).toHaveBeenCalledWith("This session's transcript no longer exists.");
    expect(d.forget).toHaveBeenCalledWith(SID);
  });

  it('does not forget when the transcript exists', async () => {
    const d = deps();
    expect(await new Switcher(d).open(SID)).toBe('command');
    expect(d.forget).not.toHaveBeenCalled();
  });

  it('uses the official command first', async () => {
    const d = deps();
    const sw = new Switcher(d);
    expect(await sw.open(SID)).toBe('command');
    expect(d.exec).toHaveBeenCalledWith('claude-vscode.primaryEditor.open', SID);
    expect(sw.activeId).toBe(SID);
  });

  it('falls back to uri when command throws', async () => {
    const d = deps({ exec: vi.fn(async () => { throw new Error('command not found'); }) });
    expect(await new Switcher(d).open(SID)).toBe('uri');
    expect(d.openExternal).toHaveBeenCalledWith(`vscode://anthropic.claude-code/open?session=${SID}`);
  });

  it('drops the optimistic highlight when neither command nor uri opened anything', async () => {
    const d = deps({ exec: vi.fn(async () => { throw new Error('x'); }), openExternal: vi.fn(async () => false) });
    const sw = new Switcher(d);
    expect(await sw.open(SID)).toBe('uri-failed');
    expect(sw.activeId).toBeUndefined();
  });

  const failingExec = () => vi.fn(async () => { throw new Error('x'); });

  it('onDidOpen fires after the command succeeds', async () => {
    const sw = new Switcher(deps());
    const seen: string[] = [];
    sw.onDidOpen(id => seen.push(id));
    await sw.open(SID);
    expect(seen).toEqual([SID]);
  });

  it('onDidOpen fires when the URI fallback opens', async () => {
    const sw = new Switcher(deps({ exec: failingExec() }));
    const seen: string[] = [];
    sw.onDidOpen(id => seen.push(id));
    expect(await sw.open(SID)).toBe('uri');
    expect(seen).toEqual([SID]);
  });

  it('URI fallback that opens nothing returns uri-failed and does not fire', async () => {
    const sw = new Switcher(deps({ exec: failingExec(), openExternal: vi.fn(async () => { throw new Error('y'); }) }));
    const seen: string[] = [];
    sw.onDidOpen(id => seen.push(id));
    expect(await sw.open(SID)).toBe('uri-failed');
    expect(seen).toEqual([]);
  });

  it('invalid and missing do not fire', async () => {
    const seen: string[] = [];
    const a = new Switcher(deps());
    a.onDidOpen(id => seen.push(id));
    await a.open('../../etc');
    const b = new Switcher(deps({ hasClaudeExtension: () => false }));
    b.onDidOpen(id => seen.push(id));
    await b.open(SID);
    expect(seen).toEqual([]);
  });

  it('keeps the highlight when the uri fallback opened', async () => {
    const d = deps({ exec: vi.fn(async () => { throw new Error('x'); }) });
    const sw = new Switcher(d);
    await sw.open(SID);
    expect(sw.activeId).toBe(SID);
  });

  it('uses uriScheme', async () => {
    const d = deps({ uriScheme: 'vscode-insiders', exec: vi.fn(async () => { throw new Error('x'); }) });
    await new Switcher(d).open(SID);
    expect(d.openExternal).toHaveBeenCalledWith(`vscode-insiders://anthropic.claude-code/open?session=${SID}`);
  });

  it('notifies once when the Claude Code extension is missing', async () => {
    const d = deps({ hasClaudeExtension: () => false });
    const sw = new Switcher(d);
    expect(await sw.open(SID)).toBe('missing');
    expect(await sw.open(SID)).toBe('missing');
    expect(d.notify).toHaveBeenCalledTimes(1);
  });

  it('fires onDidChangeActive when the active session changes', async () => {
    const sw = new Switcher(deps());
    const seen: (string | undefined)[] = [];
    sw.onDidChangeActive(id => seen.push(id));
    await sw.open(SID);
    await sw.open(SID);
    sw.setActive(undefined);
    expect(seen).toEqual([SID, undefined]);
  });
});

describe('matchTabToSession', () => {
  const sessions = [{ id: 'a', title: 'Fix login' }, { id: 'b', title: 'Refactor' }, { id: 'c', title: 'Refactor' }];
  it('matches a unique title on a Claude tab', () => {
    expect(matchTabToSession('Fix login', 'mainThreadWebview-claudeVSCodePanel', sessions)).toBe('a');
  });
  it('label hint ignored when ambiguous', () => {
    expect(matchTabToSession('Refactor', 'mainThreadWebview-claudeVSCodePanel', sessions)).toBeUndefined();
  });
  it('ignores non-Claude tabs', () => {
    expect(matchTabToSession('Fix login', 'markdown.preview', sessions)).toBeUndefined();
  });
});

describe('TabSessions', () => {
  const sessions = [{ id: 'a', title: 'Fix login' }, { id: 'b', title: 'Refactor' }, { id: 'c', title: 'Refactor' }];
  const claude = 'mainThreadWebview-claudeVSCodePanel';
  const tab = (key: string, label: string, viewType = claude) => ({ key, label, viewType });

  it('clears on a non-Claude tab or no tab, even right after a click', () => {
    const t = new TabSessions<string>();
    t.bind('T1', 'b');
    expect(t.resolve(tab('F', 'x.ts', 'default'), sessions, undefined)).toBeUndefined();
    expect(t.resolve(undefined, sessions, 'b')).toBeUndefined();
  });

  it('switches to a positively identified Claude session by title', () => {
    expect(new TabSessions<string>().resolve(tab('T', 'Fix login'), sessions, undefined)).toBe('a');
  });

  it('follows the tab a click landed in, whatever its title', () => {
    const t = new TabSessions<string>();
    t.bind('T1', 'b');
    expect(t.resolve(tab('T1', 'Refactor'), sessions, undefined)).toBe('b');
    expect(t.resolve(tab('T1', 'Claude Code'), sessions, undefined)).toBe('b');
  });

  it('clears when another, unidentifiable Claude tab is opened outside the panel (regression)', () => {
    const t = new TabSessions<string>();
    t.bind('T1', 'b');
    expect(t.resolve(tab('T2', 'Claude Code'), sessions, undefined)).toBeUndefined();
    expect(t.resolve(tab('T3', 'Refactor'), sessions, undefined)).toBeUndefined();
    // Coming back to the clicked tab restores it.
    expect(t.resolve(tab('T1', 'Refactor'), sessions, undefined)).toBe('b');
  });

  it('binds an unbound Claude tab to the session a click is opening', () => {
    const t = new TabSessions<string>();
    expect(t.resolve(tab('T1', 'Claude Code'), sessions, 'b')).toBe('b');
    expect(t.resolve(tab('T1', 'Claude Code'), sessions, undefined)).toBe('b');
  });

  it('keeps one tab per session: rebinding drops the old tab', () => {
    const t = new TabSessions<string>();
    t.bind('T1', 'b');
    t.bind('T2', 'b');
    expect(t.resolve(tab('T1', 'Claude Code'), sessions, undefined)).toBeUndefined();
    expect(t.resolve(tab('T2', 'Claude Code'), sessions, undefined)).toBe('b');
  });

  it('a unique title wins over an old binding (the tab switched conversation)', () => {
    const t = new TabSessions<string>();
    t.bind('T1', 'b');
    expect(t.resolve(tab('T1', 'Fix login'), sessions, undefined)).toBe('a');
  });

  it('prunes bindings of closed tabs', () => {
    const t = new TabSessions<string>();
    t.bind('T1', 'b');
    t.prune(new Set(['T2']));
    expect(t.resolve(tab('T1', 'Claude Code'), sessions, undefined)).toBeUndefined();
  });
});

describe('Switcher.opening', () => {
  it('is set while the open command runs and cleared afterwards', async () => {
    let during: string | undefined;
    const sw: Switcher = new Switcher(deps({ exec: vi.fn(async () => { during = sw.opening; }) }));
    await sw.open(SID);
    expect(during).toBe(SID);
    expect(sw.opening).toBeUndefined();
  });
  it('is cleared when opening fails', async () => {
    const sw = new Switcher(deps({ exec: vi.fn(async () => { throw new Error('x'); }), openExternal: vi.fn(async () => false) }));
    expect(await sw.open(SID)).toBe('uri-failed');
    expect(sw.opening).toBeUndefined();
  });
});
