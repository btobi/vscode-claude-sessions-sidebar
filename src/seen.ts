import type { SessionState } from './types';

export function isUnread(s: Pick<SessionState, 'status' | 'waitingSince'>, seenAt: number | undefined): boolean {
  if (s.status !== 'yourturn' && s.status !== 'approval') return false;
  if (s.waitingSince === undefined) return false;
  return !(seenAt !== undefined && seenAt >= s.waitingSince);
}

export function autoSeenId(i: {
  activeId?: string; windowFocused: boolean; activeTabSessionId?: string;
  sessions: SessionState[]; seen: Record<string, number>; seenBaseline?: number;
}): string | undefined {
  if (!i.windowFocused || i.activeTabSessionId === undefined || i.activeId === undefined || i.activeTabSessionId !== i.activeId) return undefined;
  const s = i.sessions.find(x => x.sessionId === i.activeId);
  return s && isUnread(s, i.seen[s.sessionId] ?? i.seenBaseline) ? i.activeId : undefined;
}
