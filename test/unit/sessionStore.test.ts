import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionStore } from '../../src/store/sessionStore';
import type { EventLine } from '../../src/types';

const ev = (sid: string, ts: number, e: EventLine['e'], over: Partial<EventLine> = {}): EventLine =>
  ({ v: 1, ts, e, sid, cwd: '/work/a', ...over });

describe('SessionStore', () => {
  let alive: Set<number>;
  let store: SessionStore | undefined;
  const make = (eventsDir = '/nonexistent'): SessionStore =>
    new SessionStore(() => ['/work/a'], { isAlive: pid => pid === undefined || alive.has(pid), eventsDir, platform: 'linux' });

  beforeEach(() => { alive = new Set(); vi.useFakeTimers(); });
  afterEach(() => { store?.dispose(); store = undefined; vi.useRealTimers(); });

  it('filters other workspaces', () => {
    store = make();
    store.ingest('a', [ev('a', 1, 'SessionStart')]);
    store.ingest('b', [ev('b', 1, 'SessionStart', { cwd: '/work/b' })]);
    store.ingest('c', [ev('c', 1, 'SessionStart', { cwd: '/elsewhere', projectDir: '/work/a/sub' })]);
    expect(store.all().map(s => s.sessionId).sort()).toEqual(['a', 'c']);
    expect(store.get('b')?.sessionId).toBe('b');
  });

  it('excludes hidden', () => {
    store = make();
    store.ingest('a', [ev('a', 1, 'SessionStart'), ev('a', 2, 'SessionEnd', { reason: 'clear' })]);
    store.ingest('b', [ev('b', 1, 'SessionStart'), ev('b', 2, 'SessionEnd', { reason: 'logout' })]);
    expect(store.all().map(s => s.sessionId)).toEqual(['b']);
  });

  it('applies lines in timestamp order onto existing state and reports status changes', () => {
    store = make();
    const changes: string[] = [];
    store.onDidChangeStatus(c => changes.push(`${c.sessionId}:${c.from ?? 'none'}>${c.to}`));
    store.ingest('a', [ev('a', 2, 'UserPromptSubmit'), ev('a', 1, 'SessionStart')]);
    store.ingest('a', [ev('a', 3, 'Stop')]);
    expect(store.get('a')?.status).toBe('yourturn');
    expect(changes).toEqual(['a:none>working', 'a:working>yourturn']);
  });

  it('re-folds when a line older than the applied ones arrives in a later batch', () => {
    store = make();
    store.ingest('a', [ev('a', 2, 'Stop')]);
    store.ingest('a', [ev('a', 1, 'UserPromptSubmit')]);
    expect(store.get('a')?.status).toBe('yourturn');

    store.ingest('b', [ev('b', 1, 'SessionStart'), ev('b', 2, 'UserPromptSubmit')]);
    store.ingest('b', [ev('b', 4, 'PermissionRequest', { tool: 'Bash' })]);
    store.ingest('b', [ev('b', 3, 'PostToolUse')]);
    expect(store.get('b')).toMatchObject({ status: 'approval', pendingTool: 'Bash' });
  });

  it('keeps a lost session lost across a re-fold until a newer event arrives', () => {
    store = make();
    store.ingest('a', [ev('a', 10, 'UserPromptSubmit', { ppid: 200 })]);
    store.livenessTick(100);
    expect(store.get('a')).toMatchObject({ status: 'ended', endReason: 'lost' });
    store.ingest('a', [ev('a', 5, 'SessionStart')]); // older line -> re-fold
    expect(store.get('a')).toMatchObject({ status: 'ended', endReason: 'lost' });
    store.ingest('a', [ev('a', 50, 'Stop')]); // newer than maxTs but not than markDead time
    expect(store.get('a')).toMatchObject({ status: 'ended', endReason: 'lost' });
    alive.add(200);
    store.ingest('a', [ev('a', 150, 'UserPromptSubmit')]); // newer than markDead time -> revived
    expect(store.get('a')?.status).toBe('working');
    store.ingest('a', [ev('a', 120, 'Stop')]); // re-fold, no longer dead
    expect(store.get('a')?.status).toBe('working');
  });

  it('reset drops earlier lines and re-folds from scratch', () => {
    store = make();
    store.ingest('a', [ev('a', 1, 'SessionStart'), ev('a', 2, 'UserPromptSubmit')]);
    store.ingest('a', [], true);
    expect(store.get('a')).toBeUndefined();
    store.ingest('a', [ev('a', 3, 'SessionStart')]);
    expect(store.get('a')?.status).toBe('yourturn');
    store.ingest('a', [ev('a', 7, 'PermissionRequest')], true);
    expect(store.get('a')).toMatchObject({ status: 'approval', statusBeforeApproval: 'yourturn', firstSeenAt: 7 });
  });

  it('liveness tick marks dead sessions ended/lost', () => {
    store = make();
    alive.add(100);
    store.ingest('a', [ev('a', 1, 'UserPromptSubmit', { ppid: 100 })]);
    store.ingest('b', [ev('b', 1, 'UserPromptSubmit', { ppid: 200 })]);
    store.ingest('c', [ev('c', 1, 'SessionStart', { ppid: 300 }), ev('c', 2, 'SessionEnd', { reason: 'logout' })]);
    const changes: string[] = [];
    store.onDidChangeStatus(c => changes.push(`${c.sessionId}:${c.from}>${c.to}`));
    store.livenessTick(1000);
    expect(store.get('a')?.status).toBe('working');
    expect(store.get('b')).toMatchObject({ status: 'ended', endReason: 'lost' });
    expect(store.get('c')?.endReason).toBe('logout');
    expect(changes).toEqual(['b:working>ended']);
  });

  it('coalesces change events', () => {
    store = make();
    const fire = vi.fn();
    store.onDidChange(fire);
    for (let i = 0; i < 20; i++) store.ingest('a', [ev('a', i, 'UserPromptSubmit')]);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(fire).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 100; i++) { store.ingest('a', [ev('a', 100 + i, 'Stop')]); vi.advanceTimersByTime(10); }
    // 1 s of continuous changes -> at most 4 events
    expect(fire.mock.calls.length - 1).toBeLessThanOrEqual(4);
    vi.advanceTimersByTime(1000);
    const n = fire.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(fire).toHaveBeenCalledTimes(n);
  });

  it('prune deletes event files older than retention and forgets their sessions', async () => {
    vi.useRealTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-prune-'));
    try {
      store = make(dir);
      const past = new Date(Date.now() - 20 * 86_400_000);
      fs.writeFileSync(path.join(dir, 'old.jsonl'), '');
      fs.utimesSync(path.join(dir, 'old.jsonl'), past, past);
      fs.writeFileSync(path.join(dir, 'new.jsonl'), '');
      fs.writeFileSync(path.join(dir, 'keep.txt'), '');
      fs.utimesSync(path.join(dir, 'keep.txt'), past, past);
      store.ingest('old', [ev('old', 1, 'SessionStart')]);
      await store.prune(14);
      expect(fs.readdirSync(dir).sort()).toEqual(['keep.txt', 'new.jsonl']);
      expect(store.get('old')).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('SessionStore orphan cleanup', () => {
  let store: SessionStore | undefined;
  let dir: string;
  const make = (eventsDir: string): SessionStore =>
    new SessionStore(() => ['/work/a'], { isAlive: () => true, eventsDir, platform: 'linux' });
  const ended = (s: SessionStore, sid: string, over: Partial<EventLine> = {}): void => {
    s.ingest(sid, [ev(sid, 1, 'SessionStart', over), ev(sid, 2, 'SessionEnd', over)]);
    fs.writeFileSync(path.join(dir, `${sid}.jsonl`), '');
  };

  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-orphan-')); store = make(dir); });
  afterEach(() => { store?.dispose(); store = undefined; fs.rmSync(dir, { recursive: true, force: true }); });

  it('forgetOrphans removes ended sessions without transcript path and deletes their event file', async () => {
    ended(store!, 'a');
    expect(await store!.forgetOrphans(() => true)).toEqual(['a']);
    expect(store!.get('a')).toBeUndefined();
    expect(fs.existsSync(path.join(dir, 'a.jsonl'))).toBe(false);
  });

  it('forgetOrphans removes ended sessions whose transcript file is missing', async () => {
    ended(store!, 'a', { tp: '/gone.jsonl' });
    expect(await store!.forgetOrphans(() => false)).toEqual(['a']);
    expect(store!.get('a')).toBeUndefined();
  });

  it('forgetOrphans keeps ended sessions whose transcript exists', async () => {
    ended(store!, 'a', { tp: '/here.jsonl' });
    expect(await store!.forgetOrphans(p => p === '/here.jsonl')).toEqual([]);
    expect(store!.get('a')).toBeDefined();
    expect(fs.existsSync(path.join(dir, 'a.jsonl'))).toBe(true);
  });

  it('forgetOrphans keeps running sessions without a transcript', async () => {
    store!.ingest('a', [ev('a', 1, 'SessionStart', { tp: '/not-yet.jsonl' })]);
    store!.ingest('b', [ev('b', 1, 'SessionStart')]);
    expect(await store!.forgetOrphans(() => false)).toEqual([]);
    expect(store!.get('a')).toBeDefined();
    expect(store!.get('b')).toBeDefined();
  });

  it('forgetOrphans also removes orphans from other workspaces', async () => {
    ended(store!, 'a', { cwd: '/elsewhere' });
    expect(store!.all()).toEqual([]);
    expect(await store!.forgetOrphans(() => false)).toEqual(['a']);
    expect(store!.get('a')).toBeUndefined();
  });

  it('forget does not throw when the event file cannot be removed', async () => {
    store!.dispose();
    store = make('/nonexistent');
    store.ingest('a', [ev('a', 1, 'SessionStart')]);
    await expect(store.forget('a')).resolves.toBeUndefined();
    expect(store.get('a')).toBeUndefined();
  });

  it('forgetIfOrphan keeps a running session without transcript (click on a fresh tab)', async () => {
    store!.ingest('a', [ev('a', 1, 'SessionStart', { tp: '/not-yet.jsonl' })]);
    expect(await store!.forgetIfOrphan('a', () => false)).toBe(false);
    expect(store!.get('a')).toBeDefined();
  });

  it('forgetIfOrphan forgets an ended session whose transcript is gone', async () => {
    ended(store!, 'a', { tp: '/gone.jsonl' });
    expect(await store!.forgetIfOrphan('a', () => false)).toBe(true);
    expect(store!.get('a')).toBeUndefined();
  });
});
