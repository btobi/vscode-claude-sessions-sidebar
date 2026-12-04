import { describe, it, expect } from 'vitest';
import { isUnread, autoSeenId } from '../../src/seen';
import type { SessionState } from '../../src/types';

function sess(id: string, o: Partial<SessionState> = {}): SessionState {
  return { sessionId: id, status: 'yourturn', hidden: false, firstSeenAt: 1, lastActionAt: 1, contextUnknown: false, backgroundTasks: 0, subagents: [], waitingSince: 10, ...o };
}

describe('isUnread', () => {
  it('is true when waiting and never seen', () => {
    expect(isUnread({ status: 'yourturn', waitingSince: 10 }, undefined)).toBe(true);
    expect(isUnread({ status: 'approval', waitingSince: 10 }, undefined)).toBe(true);
  });
  it('is false when seenAt equals waitingSince', () => {
    expect(isUnread({ status: 'yourturn', waitingSince: 10 }, 10)).toBe(false);
  });
  it('is true when seenAt predates waitingSince', () => {
    expect(isUnread({ status: 'yourturn', waitingSince: 10 }, 9)).toBe(true);
  });
  it('is false without waitingSince', () => {
    expect(isUnread({ status: 'yourturn', waitingSince: undefined }, undefined)).toBe(false);
  });
  it('is false for working and ended even with waitingSince', () => {
    expect(isUnread({ status: 'working', waitingSince: 10 }, undefined)).toBe(false);
    expect(isUnread({ status: 'ended', waitingSince: 10 }, undefined)).toBe(false);
  });
});

describe('autoSeenId', () => {
  const base = { activeId: 'a', windowFocused: true, activeTabSessionId: 'a' as string | undefined, sessions: [sess('a')], seen: {} as Record<string, number> };
  it('returns the id when focused, tab matches the active session and unread', () => {
    expect(autoSeenId(base)).toBe('a');
  });
  it('returns undefined when window not focused', () => {
    expect(autoSeenId({ ...base, windowFocused: false })).toBeUndefined();
  });
  it('tab label matching a different session returns undefined', () => {
    expect(autoSeenId({ ...base, activeTabSessionId: 'b' })).toBeUndefined();
  });
  it('no matching tab session returns undefined', () => {
    expect(autoSeenId({ ...base, activeTabSessionId: undefined })).toBeUndefined();
  });
  it('returns undefined when already seen', () => {
    expect(autoSeenId({ ...base, seen: { a: 10 } })).toBeUndefined();
  });
  it('uses the baseline when there is no seen entry', () => {
    expect(autoSeenId({ ...base, seenBaseline: 50 })).toBeUndefined();
    expect(autoSeenId({ ...base, seenBaseline: 5 })).toBe('a');
    expect(autoSeenId({ ...base, seenBaseline: 50, seen: { a: 1 } })).toBe('a');
  });
  it('returns undefined when activeId unknown or missing', () => {
    expect(autoSeenId({ ...base, activeId: 'zzz' })).toBeUndefined();
    expect(autoSeenId({ ...base, activeId: undefined })).toBeUndefined();
  });
  it('returns undefined when session is working', () => {
    expect(autoSeenId({ ...base, sessions: [sess('a', { status: 'working' })] })).toBeUndefined();
  });
});
