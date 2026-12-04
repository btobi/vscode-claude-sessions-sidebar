import { describe, it, expect } from 'vitest';
import { filterView, highlight } from '../../src/webview/filter';
import type { CardVM, ViewModel } from '../../src/viewModel';

function card(id: string, title: string, branch?: string): CardVM {
  return {
    id, title, branch, status: 'yourturn', statusLabel: 'Your turn', ago: '1s ago', lastActionAt: 0, ctxLevel: 'unknown', ctxLabel: 'unknown',
    tokensLabel: '— / 200k', active: false, subs: [], runningSubs: 0, totalSubs: 0, subsOpen: false, unread: false,
  };
}

const waiting = [card('w1', 'Fix Login bug', 'feat/auth'), card('w2', 'Write docs')];
const working = [card('k1', 'Refactor store', 'main')];
const vm: ViewModel = {
  groups: [
    { key: 'waiting', title: 'WAITING ON YOU', cards: waiting, collapsible: false, open: true },
    { key: 'working', title: 'WORKING', cards: working, collapsible: false, open: true },
  ],
  waiting, working,
  done: [{ id: 'd1', title: 'Old task', branch: 'release/login', started: '2h ago', startedTitle: 'Started' }, { id: 'd2', title: 'Other', started: '01.11.2026', startedTitle: 'Started' }],
  doneOpen: false, compact: false, animations: false, sweepMs: 0, sparkle: 'off', health: 'ok', empty: false, keys: { next: '', nextWaiting: '', markDone: '' },
};

const g = (f: ReturnType<typeof filterView>, key: string) => f.groups.find(x => x.key === key)!.cards;

describe('filterView', () => {
  it('a collapsed group opens only while it has matches', () => {
    const stale: ViewModel = { ...vm, groups: [{ key: 'stale', title: 'STALE', cards: waiting, collapsible: true, open: false }] };
    expect(filterView(stale, '', false).groups[0].open).toBe(false);
    expect(filterView(stale, 'login', false).groups[0].open).toBe(true);
    expect(filterView(stale, 'nothing', false).groups[0].open).toBe(false);
    const openStale: ViewModel = { ...stale, groups: [{ ...stale.groups[0], open: true }] };
    expect(filterView(openStale, '', false).groups[0].open).toBe(true);
  });

  it('empty query returns everything', () => {
    const f = filterView(vm, '', false);
    expect(g(f, 'waiting')).toEqual(vm.waiting);
    expect(g(f, 'working')).toEqual(vm.working);
    expect(f.done).toEqual(vm.done);
    expect(f.query).toBe('');
  });

  it('matches title case-insensitively', () => {
    const f = filterView(vm, 'LOGIN', false);
    expect(g(f, 'waiting').map(c => c.id)).toEqual(['w1']);
    expect(g(f, 'working')).toEqual([]);
  });

  it('matches branch', () => {
    const f = filterView(vm, 'main', false);
    expect(g(f, 'working').map(c => c.id)).toEqual(['k1']);
    expect(g(filterView(vm, 'feat/', false), 'waiting').map(c => c.id)).toEqual(['w1']);
  });

  it('counts are matches over totals', () => {
    const f = filterView(vm, 'login', false);
    expect(f.groups.map(x => x.count)).toEqual([[1, 2], [0, 1]]);
    expect(f.counts).toEqual({ done: [1, 2] });
    expect(filterView(vm, '', false).groups.map(x => x.count)).toEqual([[2, 2], [1, 1]]);
  });

  it('done opens only while it has matches', () => {
    expect(filterView(vm, 'login', false).doneOpen).toBe(true);
    expect(filterView(vm, 'docs', true).doneOpen).toBe(false);
  });

  it('restores saved done state when cleared', () => {
    expect(filterView(vm, '', true).doneOpen).toBe(true);
    expect(filterView(vm, '', false).doneOpen).toBe(false);
  });

  it('whitespace-only query is empty', () => {
    const f = filterView(vm, '   ', true);
    expect(g(f, 'waiting')).toEqual(vm.waiting);
    expect(f.doneOpen).toBe(true);
    expect(f.query).toBe('');
  });

  it('does not match across the title/branch separator', () => {
    expect(g(filterView(vm, 'bug feat', false), 'waiting')).toEqual([]);
  });
});

describe('highlight', () => {
  it('returns first match segments', () => {
    expect(highlight('Fix Login bug, login again', ' login ')).toEqual({ before: 'Fix ', match: 'Login', after: ' bug, login again' });
  });

  it('returns null without query or match', () => {
    expect(highlight('abc', '')).toBeNull();
    expect(highlight('abc', 'x')).toBeNull();
  });
});
