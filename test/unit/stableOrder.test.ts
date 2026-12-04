import { describe, it, expect } from 'vitest';
import { freezeOrder, orderDiffers } from '../../src/webview/stableOrder';
import type { CardVM, ViewModel } from '../../src/viewModel';

const card = (id: string, ago = '1s ago'): CardVM => ({
  id, title: id, status: 'working', statusLabel: 'Working', ago, lastActionAt: 0, ctxLevel: 'unknown', ctxLabel: 'unknown',
  tokensLabel: '— / 200k', active: false, subs: [], runningSubs: 0, totalSubs: 0, subsOpen: false, unread: false,
});
const vmOf = (waiting: CardVM[], working: CardVM[]): ViewModel => ({
  groups: [
    { key: 'waiting', title: 'W', cards: waiting, collapsible: false, open: true },
    { key: 'working', title: 'K', cards: working, collapsible: false, open: true },
  ],
  waiting, working, done: [], doneOpen: false, compact: false, animations: false, sweepMs: 0, sparkle: 'off', health: 'ok', empty: false, keys: { next: 'a', nextWaiting: 'b', markDone: 'c' },
});

describe('freezeOrder', () => {
  it('keeps the shown order but takes fresh card data', () => {
    const out = freezeOrder(vmOf([], [card('b', '9s ago'), card('a', '9s ago')]), vmOf([], [card('a'), card('b')]));
    expect(out.working.map(c => c.id)).toEqual(['a', 'b']);
    expect(out.working[0].ago).toBe('9s ago');
  });
  it('appends new cards, drops vanished ones', () => {
    const out = freezeOrder(vmOf([], [card('n'), card('b')]), vmOf([], [card('a'), card('b')]));
    expect(out.working.map(c => c.id)).toEqual(['b', 'n']);
  });
});

const yt = (id: string): CardVM => ({ ...card(id), status: 'yourturn' });
const recOf = (current: CardVM[], stale: CardVM[]): ViewModel => ({
  ...vmOf([], []),
  groups: [
    { key: 'current', title: 'CURRENT', cards: current, collapsible: false, open: true },
    { key: 'stale', title: 'STALE', cards: stale, collapsible: true, open: true },
  ],
  waiting: [...current, ...stale].filter(c => c.status !== 'working'),
  working: [...current, ...stale].filter(c => c.status === 'working'),
});

describe('freezeOrder (recency groups)', () => {
  it('keeps the shown order per group and re-derives the status lists', () => {
    const out = freezeOrder(recOf([yt('b'), card('a')], [yt('s')]), recOf([card('a'), yt('b')], [yt('s')]));
    expect(out.groups[0].cards.map(c => c.id)).toEqual(['a', 'b']);
    expect(out.waiting.map(c => c.id)).toEqual(['b', 's']);
    expect(out.working.map(c => c.id)).toEqual(['a']);
  });
  it('a card moving current to stale while frozen appears once, appended to stale', () => {
    const out = freezeOrder(recOf([card('a')], [yt('s'), yt('b')]), recOf([card('a'), yt('b')], [yt('s')]));
    expect(out.groups.map(g => g.cards.map(c => c.id))).toEqual([['a'], ['s', 'b']]);
    expect(orderDiffers(recOf([card('a'), yt('b')], [yt('s')]), recOf([card('a')], [yt('s'), yt('b')]))).toBe(true);
  });
});

describe('orderDiffers', () => {
  it('is false for identical per-section order', () => {
    expect(orderDiffers(vmOf([card('w')], [card('a'), card('b')]), vmOf([card('w')], [card('a'), card('b')]))).toBe(false);
  });
  it('detects reordering within a section', () => {
    expect(orderDiffers(vmOf([], [card('a'), card('b')]), vmOf([], [card('b'), card('a')]))).toBe(true);
  });
  it('detects a card moving working to waiting even when the joined order is unchanged', () => {
    const frozen = freezeOrder(vmOf([yt('x')], [card('y')]), vmOf([], [card('x'), card('y')]));
    expect(frozen.working.map(c => c.id)).toEqual(['y']);
    expect(orderDiffers(vmOf([], [card('x'), card('y')]), vmOf([yt('x')], [card('y')]))).toBe(true);
  });
  it('detects membership changes', () => {
    expect(orderDiffers(vmOf([], [card('a')]), vmOf([], []))).toBe(true);
  });
});
