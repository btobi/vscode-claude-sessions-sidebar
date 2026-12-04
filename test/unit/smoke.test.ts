import { describe, expect, it } from 'vitest';
import { HOOK_EVENTS } from '../../src/types';

describe('shared types', () => {
  it('hooks exactly 12 events and not PreToolUse', () => {
    expect(HOOK_EVENTS.length).toBe(12);
    expect((HOOK_EVENTS as readonly string[]).includes('PreToolUse')).toBe(false);
  });
});
