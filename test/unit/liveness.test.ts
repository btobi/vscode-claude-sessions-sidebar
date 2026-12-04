import { describe, it, expect } from 'vitest';
import { isAlive, markDead } from '../../src/store/liveness';
import type { SessionState } from '../../src/types';

const throwing = (code: string) => () => { throw Object.assign(new Error(code), { code }); };
const base = (over: Partial<SessionState> = {}): SessionState => ({
  sessionId: 's', status: 'working', hidden: false, firstSeenAt: 1, lastActionAt: 5, contextUnknown: false, backgroundTasks: 0, subagents: [], ...over,
});

describe('isAlive', () => {
  it('ESRCH → false', () => expect(isAlive(1, throwing('ESRCH'))).toBe(false));
  it('EPERM → true', () => expect(isAlive(1, throwing('EPERM'))).toBe(true));
  it('no throw → true', () => expect(isAlive(1, () => true)).toBe(true));
  it('undefined pid → true', () => expect(isAlive(undefined, throwing('ESRCH'))).toBe(true));
});

describe('markDead', () => {
  it('sets ended/lost, clears pending, completes subagents, keeps lastActionAt', () => {
    const s = base({ status: 'approval', pendingTool: 'Bash', pendingAgentId: 'a', statusBeforeApproval: 'working',
      subagents: [{ agentId: 'a', agentType: 'x', status: 'running', startedAt: 2 }] });
    const d = markDead(s, 99);
    expect(d).toMatchObject({ status: 'ended', endReason: 'lost', lastActionAt: 5 });
    expect(d.pendingTool).toBeUndefined();
    expect(d.pendingAgentId).toBeUndefined();
    expect(d.statusBeforeApproval).toBeUndefined();
    expect(d.subagents[0]).toMatchObject({ status: 'completed', endedAt: 99 });
    expect(s.status).toBe('approval');
    expect(s.subagents[0].status).toBe('running');
  });
  it('leaves an already-ended session untouched', () => {
    const s = base({ status: 'ended', endReason: 'logout' });
    expect(markDead(s, 99)).toEqual(s);
    expect(markDead(s, 99).endReason).toBe('logout');
  });
});
