import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyInterrupt, Enricher, INTERRUPT_GRACE_MS, mergeSubagentDetails, needsPeriodicEnrich, sessionsToEnrich } from '../../src/store/enricher';
import type { SessionState, TranscriptInfo } from '../../src/types';

const sid = '11111111-2222-3333-4444-555555555555';
const session = (over: Partial<SessionState> = {}): SessionState => ({
  sessionId: sid, transcriptPath: `/p/${sid}.jsonl`, status: 'working', hidden: false,
  firstSeenAt: 1, lastActionAt: 1, contextUnknown: false, backgroundTasks: 0, subagents: [], ...over,
});

describe('Enricher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('debounces to one read per 2 s per session', async () => {
    const read = vi.fn(async (): Promise<TranscriptInfo> => ({ mtimeMs: 1, contextTokens: 10 }));
    const e = new Enricher(read, vi.fn(async () => ({})), 2000, { statMtime: async () => 1 });
    e.request(session()); e.request(session()); e.request(session());
    await vi.advanceTimersByTimeAsync(1999);
    expect(read).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(e.info().get(sid)?.contextTokens).toBe(10);
  });

  it('reads subagent details from the session subagents dir and fires change', async () => {
    const readSub = vi.fn(async (_dir: string, id: string) => ({ description: `d-${id}`, model: 'claude-haiku-5-5' }));
    const e = new Enricher(async () => ({ mtimeMs: 1 }), readSub, 2000, { statMtime: async () => 1 });
    const changed = vi.fn(); e.onDidChange(changed);
    e.request(session({ subagents: [{ agentId: 'a1', agentType: 'Explore', status: 'running', startedAt: 1 }] }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(readSub).toHaveBeenCalledWith(`/p/${sid}/subagents`, 'a1');
    expect(e.subDetails(sid).get('a1')?.description).toBe('d-a1');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('skips sessions without a transcript path', async () => {
    const read = vi.fn(async () => ({ mtimeMs: 1 }));
    const e = new Enricher(read, vi.fn(async () => ({})));
    e.request(session({ transcriptPath: undefined }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).not.toHaveBeenCalled();
  });

  it('dispose cancels pending reads', async () => {
    const read = vi.fn(async () => ({ mtimeMs: 1 }));
    const e = new Enricher(read, vi.fn(async () => ({})));
    e.request(session()); e.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).not.toHaveBeenCalled();
  });

  it('skips the transcript read when its mtime is unchanged', async () => {
    let mtime = 100;
    const read = vi.fn(async (): Promise<TranscriptInfo> => ({ mtimeMs: mtime, contextTokens: 10 }));
    const e = new Enricher(read, vi.fn(async () => ({})), 2000, { statMtime: async () => mtime });
    const changed = vi.fn(); e.onDidChange(changed);
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    mtime = 200;
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('re-reads subagents that are running, new, or changed status even when the transcript is unchanged', async () => {
    const readSub = vi.fn(async () => ({}));
    const e = new Enricher(async () => ({ mtimeMs: 1 }), readSub, 2000, { statMtime: async () => 1 });
    const a1 = { agentId: 'a1', agentType: 'Explore', status: 'completed' as const, startedAt: 1 };
    const a2 = { agentId: 'a2', agentType: 'Explore', status: 'running' as const, startedAt: 2 };
    e.request(session({ subagents: [a1] }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(readSub).toHaveBeenCalledTimes(1);
    e.request(session({ subagents: [a1] })); // nothing new, transcript unchanged
    await vi.advanceTimersByTimeAsync(2000);
    expect(readSub).toHaveBeenCalledTimes(1);
    e.request(session({ subagents: [a1, a2] })); // a2 new and running
    await vi.advanceTimersByTimeAsync(2000);
    expect(readSub).toHaveBeenLastCalledWith(`/p/${sid}/subagents`, 'a2');
    expect(readSub).toHaveBeenCalledTimes(2);
    e.request(session({ subagents: [a1, { ...a2, status: 'completed' }] })); // a2 finished
    await vi.advanceTimersByTimeAsync(2000);
    expect(readSub).toHaveBeenCalledTimes(3);
    e.request(session({ subagents: [a1, { ...a2, status: 'completed' }] }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(readSub).toHaveBeenCalledTimes(3);
  });

  it('asks for a full (custom-title) scan only on the first read and keeps that custom title later', async () => {
    let mtime = 1;
    const read = vi.fn(async (_f: string, o: { firstRead: boolean }): Promise<TranscriptInfo> =>
      (o.firstRead ? { mtimeMs: mtime, customTitle: 'Named', aiTitle: 'A' } : { mtimeMs: mtime, aiTitle: 'B' }));
    const e = new Enricher(read, vi.fn(async () => ({})), 2000, { statMtime: async () => mtime });
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    mtime = 2;
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    expect(read.mock.calls.map(c => c[1].firstRead)).toEqual([true, false]);
    expect(e.info().get(sid)).toMatchObject({ customTitle: 'Named', aiTitle: 'B' });
  });

  it('swallows read errors and logs them', async () => {
    const log = vi.fn();
    const e = new Enricher(async () => { throw new Error('boom'); }, vi.fn(async () => ({})), 2000, { statMtime: async () => 1, log });
    const changed = vi.fn(); e.onDidChange(changed);
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('boom'));
    expect(changed).not.toHaveBeenCalled();
  });

  it('retain prunes sessions that are no longer requested and cancels their reads', async () => {
    const other = '99999999-2222-3333-4444-555555555555';
    const read = vi.fn(async (): Promise<TranscriptInfo> => ({ mtimeMs: 1 }));
    const e = new Enricher(read, vi.fn(async () => ({ description: 'x' })), 2000, { statMtime: async () => 1 });
    const sub = { agentId: 'a1', agentType: 'Explore', status: 'completed' as const, startedAt: 1 };
    e.request(session({ subagents: [sub] }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(e.info().has(sid)).toBe(true);
    expect(e.subDetails(sid).size).toBe(1);
    e.request(session({ sessionId: other, transcriptPath: `/p/${other}.jsonl` }));
    e.retain(new Set([other]));
    expect(e.info().has(sid)).toBe(false);
    expect(e.subDetails(sid).size).toBe(0);
    e.retain(new Set());
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(1); // the pending read for `other` was cancelled
    // a pruned session that comes back is read again (its mtime was forgotten)
    e.request(session());
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe('needsPeriodicEnrich', () => {
  it('polls working/approval sessions and sessions with running subagents only', () => {
    const sub = (status: 'running' | 'completed') => ({ agentId: 'a', agentType: 'x', status, startedAt: 1 });
    expect(needsPeriodicEnrich(session({ status: 'working' }))).toBe(true);
    expect(needsPeriodicEnrich(session({ status: 'yourturn', subagents: [sub('running')] }))).toBe(true);
    expect(needsPeriodicEnrich(session({ status: 'yourturn', subagents: [sub('completed')] }))).toBe(false);
    expect(needsPeriodicEnrich(session({ status: 'ended' }))).toBe(false);
    expect(needsPeriodicEnrich(session({ status: 'approval' }))).toBe(true); // Esc at a prompt fires no hook
  });
});

describe('sessionsToEnrich', () => {
  const other = '99999999-2222-3333-4444-555555555555';
  it('returns every session the first time, then only changed ones', () => {
    const a = session(), b = session({ sessionId: other });
    const first = sessionsToEnrich(new Map(), [a, b]);
    expect(first.changed.map(x => x.sessionId)).toEqual([sid, other]);
    expect(sessionsToEnrich(first.next, [a, b]).changed).toEqual([]);
    expect(sessionsToEnrich(first.next, [a, { ...b, lastActionAt: 2 }]).changed.map(x => x.sessionId)).toEqual([other]);
    expect(sessionsToEnrich(first.next, [{ ...a, status: 'yourturn' }, b]).changed.map(x => x.sessionId)).toEqual([sid]);
    const withSub = { ...a, subagents: [{ agentId: 'x', agentType: 'Explore', status: 'running' as const, startedAt: 1 }] };
    expect(sessionsToEnrich(first.next, [withSub, b]).changed.map(x => x.sessionId)).toEqual([sid]);
  });

  it('drops sessions that disappeared from the snapshot', () => {
    const first = sessionsToEnrich(new Map(), [session()]);
    expect(sessionsToEnrich(first.next, []).next.size).toBe(0);
  });
});

describe('mergeSubagentDetails', () => {
  it('merges subagent details by agentId without mutating input', () => {
    const s = session({ subagents: [{ agentId: 'a1', agentType: 'Explore', status: 'running', startedAt: 1 }] });
    const out = mergeSubagentDetails(s, new Map([['a1', { description: 'x', tokens: 5, agentType: 'Explore' }]]));
    expect(out.subagents[0]).toMatchObject({ agentId: 'a1', description: 'x', tokens: 5, status: 'running' });
    expect(s.subagents[0].description).toBeUndefined();
  });
});

describe('applyInterrupt', () => {
  const info = (interruptTs?: number): TranscriptInfo => ({ mtimeMs: 1, interruptTs });

  it('a working session interrupted after its last hook event becomes yourturn, unread since the interrupt', () => {
    const s = session({ status: 'working', lastActionAt: 100, workingSince: 50 });
    const out = applyInterrupt(s, info(150));
    expect(out).toMatchObject({ status: 'yourturn', waitingSince: 150 });
    expect(s.status).toBe('working'); // not mutated
  });

  it('an interrupted approval prompt becomes yourturn and keeps its waitingSince', () => {
    const s = session({ status: 'approval', lastActionAt: 100, waitingSince: 90, pendingTool: 'Bash', statusBeforeApproval: 'working' });
    const out = applyInterrupt(s, info(150));
    expect(out).toMatchObject({ status: 'yourturn', waitingSince: 90, pendingTool: undefined, statusBeforeApproval: undefined });
  });

  it('a prompt submitted after the interrupt (even within ms, a queued prompt) wins', () => {
    const s = session({ status: 'working', lastActionAt: 151, promptAt: 151 });
    expect(applyInterrupt(s, info(150))).toBe(s);
  });

  it('a straggling hook stamped just after the interrupt does not cancel it', () => {
    const s = session({ status: 'working', lastActionAt: 150 + INTERRUPT_GRACE_MS, promptAt: 10 });
    expect(applyInterrupt(s, info(150)).status).toBe('yourturn');
  });

  it('activity clearly after the interrupt (no new prompt) means work resumed', () => {
    const s = session({ status: 'working', lastActionAt: 151 + INTERRUPT_GRACE_MS, promptAt: 10 });
    expect(applyInterrupt(s, info(150))).toBe(s);
  });

  it('leaves non-running sessions and sessions without an interrupt alone', () => {
    for (const status of ['yourturn', 'ended'] as const) {
      const s = session({ status, lastActionAt: 100 });
      expect(applyInterrupt(s, info(150))).toBe(s);
    }
    const w = session({ status: 'working', lastActionAt: 100 });
    expect(applyInterrupt(w, info())).toBe(w);
    expect(applyInterrupt(w, undefined)).toBe(w);
  });
});
