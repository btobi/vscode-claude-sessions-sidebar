import { describe, it, expect } from 'vitest';
import { screenFor, cardClass, ctxStyle, subagentSummary, badgeText, moveIndex, DeferWhilePressed, fallbackFocusIndex } from '../../src/webview/view';
import type { CardVM, ViewModel } from '../../src/viewModel';

function card(id: string, over: Partial<CardVM> = {}): CardVM {
  return {
    id, title: id, status: 'yourturn', statusLabel: 'Your turn', ago: '1s ago', lastActionAt: 0, ctxLevel: 'unknown', ctxLabel: 'unknown',
    tokensLabel: '— / 200k', active: false, subs: [], runningSubs: 0, totalSubs: 0, subsOpen: false, unread: false, ...over,
  };
}

function vm(over: Partial<ViewModel> = {}): ViewModel {
  return {
    groups: [], waiting: [], working: [], done: [], doneOpen: false, compact: false, animations: false, sweepMs: 0, sparkle: 'off', health: 'ok', empty: false,
    keys: { next: 'N', nextWaiting: 'W', markDone: 'D' }, ...over,
  };
}

describe('screenFor', () => {
  it('setup states win over empty', () => {
    expect(screenFor(vm({ health: 'noHooks', empty: true }))).toBe('install');
    expect(screenFor(vm({ health: 'blocked', empty: true }))).toBe('blocked');
  });
  it('empty when there are no sessions', () => {
    expect(screenFor(vm({ empty: true }))).toBe('empty');
  });
  it('unknown health (silent) is treated like ok', () => {
    expect(screenFor(vm({ health: 'silent' }))).toBe('sessions');
    expect(screenFor(vm({ health: 'something-new' as ViewModel['health'] }))).toBe('sessions');
  });
});

describe('ctxStyle', () => {
  it('maps levels to bar and text colour classes', () => {
    expect(ctxStyle(card('a', { ctxLevel: 'split', ctxPct: 91 }))).toEqual({ bar: 'c-red', text: 'c-red-text', width: 91, unknown: false });
    expect(ctxStyle(card('a', { ctxLevel: 'warn', ctxPct: 74 }))).toEqual({ bar: 'c-yourturn', text: 'c-yourturn', width: 74, unknown: false });
    expect(ctxStyle(card('a', { ctxLevel: 'ok', ctxPct: 9 }))).toEqual({ bar: 'c-neutral', text: 'c-fg', width: 9, unknown: false });
    expect(ctxStyle(card('a'))).toEqual({ bar: undefined, text: 'c-muted', width: 100, unknown: true });
  });
  it('clamps the bar width to 0..100', () => {
    expect(ctxStyle(card('a', { ctxLevel: 'split', ctxPct: 130 })).width).toBe(100);
  });
});

describe('subagentSummary', () => {
  it('pluralises the running count', () => {
    expect(subagentSummary(1)).toBe('1 subagent running');
    expect(subagentSummary(3)).toBe('3 subagents running');
    expect(subagentSummary(0)).toBe('No subagents running');
  });
});

describe('badgeText', () => {
  it('shows total without a query and matches/total with one', () => {
    expect(badgeText([2, 5], '')).toBe('5');
    expect(badgeText([2, 5], 'x')).toBe('2/5');
  });
});

describe('DeferWhilePressed', () => {
  it('passes values through while not pressed', () => {
    const d = new DeferWhilePressed<number>();
    expect(d.offer(1)).toBe(1);
    expect(d.release()).toBeUndefined();
  });

  it('queues while pressed and hands out only the latest value on release', () => {
    const d = new DeferWhilePressed<number>();
    d.press();
    expect(d.offer(1)).toBeUndefined();
    expect(d.offer(2)).toBeUndefined();
    expect(d.release()).toBe(2);
    expect(d.release()).toBeUndefined();
    expect(d.offer(3)).toBe(3);
  });

  it('release without queued state yields nothing', () => {
    const d = new DeferWhilePressed<number>();
    d.press();
    expect(d.release()).toBeUndefined();
  });
});

describe('fallbackFocusIndex', () => {
  it('picks the card now at the old position, else the last, else the filter', () => {
    expect(fallbackFocusIndex(1, 3)).toBe(1);
    expect(fallbackFocusIndex(3, 3)).toBe(2);
    expect(fallbackFocusIndex(0, 0)).toBe(-1);
    expect(fallbackFocusIndex(-1, 3)).toBe(-1);
  });
});

describe('moveIndex', () => {
  it('moves within bounds without wrapping', () => {
    expect(moveIndex(0, 3, 'ArrowDown')).toBe(1);
    expect(moveIndex(2, 3, 'ArrowDown')).toBe(2);
    expect(moveIndex(0, 3, 'ArrowUp')).toBe(0);
    expect(moveIndex(-1, 3, 'ArrowDown')).toBe(0);
    expect(moveIndex(0, 0, 'ArrowDown')).toBe(-1);
  });
});

describe('cardClass', () => {
  it('marks unread cards so they get the glow', () => {
    expect(cardClass(card('a', { unread: true }))).toBe('card unread unread-yourturn');
    expect(cardClass(card('a', { status: 'approval', unread: true }))).toBe('card unread unread-approval');
  });
  it('plain card once seen', () => {
    expect(cardClass(card('a'))).toBe('card');
  });
  it('keeps active alongside unread', () => {
    expect(cardClass(card('a', { active: true, unread: true }))).toBe('card active unread unread-yourturn');
    expect(cardClass(card('a', { active: true }))).toBe('card active');
  });
});
