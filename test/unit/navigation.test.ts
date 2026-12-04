import { describe, it, expect } from 'vitest';
import { nextId, nextWaitingId } from '../../src/navigation';
import { statusBarContent } from '../../src/statusBarText';
import type { CardVM, ViewModel } from '../../src/viewModel';

const card = (id: string, runningSubs = 0): CardVM => ({ id, title: `t-${id}`, statusLabel: 'Your turn', runningSubs } as CardVM);
const vm = (waiting: string[], working: string[], extra: Partial<ViewModel> = {}): ViewModel => {
  const w = waiting.map(i => card(i)), k = working.map(i => card(i));
  return ({ groups: [{ key: 'waiting', cards: w, open: true }, { key: 'working', cards: k, open: true }], waiting: w, working: k, done: [], health: 'ok', ...extra }) as ViewModel;
};

describe('navigation', () => {
  it('next wraps', () => {
    const v = vm(['a', 'b'], ['c']);
    expect(nextId(v, 'a', 1)).toBe('b');
    expect(nextId(v, 'c', 1)).toBe('a');
    expect(nextId(v, 'a', -1)).toBe('c');
    expect(nextId(v, undefined, 1)).toBe('a');
    expect(nextId(v, 'gone', -1)).toBe('c');
    expect(nextId(vm([], []), 'a', 1)).toBeUndefined();
  });

  it('next follows the displayed group order', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(i => card(i));
    const v = { groups: [{ key: 'current', cards: [c, a], open: true }, { key: 'stale', cards: [b], open: true }], waiting: [a, b], working: [c] } as unknown as ViewModel;
    expect(nextId(v, undefined, 1)).toBe('c');
    expect(nextId(v, 'a', 1)).toBe('b');
    expect(nextId(v, 'b', 1)).toBe('c');
    const closed = { ...v, groups: [v.groups[0], { ...v.groups[1], open: false }] };
    expect(nextId(closed, 'a', 1)).toBe('c');
    expect(nextWaitingId(closed, 'a')).toBe('b'); // next waiting still reaches a collapsed Stale
  });

  it('nextWaiting skips working', () => {
    const v = vm(['a', 'b'], ['c']);
    expect(nextWaitingId(v, 'c')).toBe('a');
    expect(nextWaitingId(v, 'a')).toBe('b');
    expect(nextWaitingId(v, 'b')).toBe('a');
  });

  it('nextWaiting with none waiting is a no-op', () => {
    expect(nextWaitingId(vm([], ['c']), 'c')).toBeUndefined();
    expect(nextWaitingId(vm(['a'], []), 'a')).toBeUndefined();
  });
});

describe('status bar', () => {
  it('text pluralization', () => {
    const one = statusBarContent({ ...vm(['a'], ['b']), working: [card('b', 1)] });
    expect(one.text).toBe('$(comment-discussion) 1 waiting · 1 working · 1 subagent');
    expect(one.warn).toBe(true);
    expect(one.tooltip).toContain('t-a');
    const none = statusBarContent(vm([], ['b']));
    expect(none.text).toBe('$(comment-discussion) 0 waiting · 1 working · 0 subagents');
    expect(none.warn).toBe(false);
    expect(statusBarContent({ ...vm([], []), working: [card('x', 2), card('y', 2)] }).text).toContain('4 subagents');
  });

  it('health warnings replace the counts', () => {
    expect(statusBarContent(vm([], [], { health: 'noHooks' })).text).toBe('$(warning) Claude Sessions: hooks not installed');
    expect(statusBarContent(vm([], [], { health: 'blocked' })).text).toBe('$(warning) Claude Sessions: hooks blocked');
    expect(statusBarContent(vm([], [], { health: 'silent' })).text).toBe('$(warning) Claude Sessions: hooks silent');
  });
});
