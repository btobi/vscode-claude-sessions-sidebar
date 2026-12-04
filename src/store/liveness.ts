import type { SessionState } from '../types';
import { clearPending, completeRunningSubagents } from './reducer';

/** undefined pid = unknown = assume alive. ESRCH = gone; EPERM = exists but not ours. */
export function isAlive(pid: number | undefined, kill: (pid: number, signal: number) => unknown = process.kill): boolean {
  if (pid === undefined) return true;
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export function markDead(s: SessionState, now: number): SessionState {
  if (s.status === 'ended') return s;
  const d: SessionState = { ...s, status: 'ended', endReason: 'lost', subagents: [...s.subagents] };
  clearPending(d);
  completeRunningSubagents(d, now);
  return d;
}
