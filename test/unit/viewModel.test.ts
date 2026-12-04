import { describe, it, expect } from 'vitest';
import { buildViewModel, formatAgo, formatStarted, formatTokens, contextWindowFor } from '../../src/viewModel';
import { DEFAULT_SETTINGS } from '../../src/types';
import type { SessionState, TranscriptInfo, Settings } from '../../src/types';
import type { PanelStateV1 } from '../../src/panelState';

const NOW = 1_800_000_000_000;
const keys = { next: 'a', nextWaiting: 'b', markDone: 'c' };
const panel0: PanelStateV1 = { v: 1, done: {}, subagentsOpen: {}, doneSectionOpen: false, seen: {} };

function sess(id: string, o: Partial<SessionState> = {}): SessionState {
  return { sessionId: id, status: 'yourturn', hidden: false, firstSeenAt: NOW - 1000, lastActionAt: NOW - 1000, contextUnknown: false, backgroundTasks: 0, subagents: [], ...o };
}

function build(sessions: SessionState[], o: { info?: Record<string, TranscriptInfo>; panel?: PanelStateV1; settings?: Partial<Settings>; activeId?: string } = {}) {
  return buildViewModel({
    sessions, info: new Map(Object.entries(o.info ?? {})), panel: o.panel ?? panel0,
    settings: { ...DEFAULT_SETTINGS, grouping: 'status', ...o.settings }, activeId: o.activeId, health: 'ok', now: NOW, keys,
  });
}

const info = (o: Partial<TranscriptInfo> = {}): TranscriptInfo => ({ mtimeMs: NOW, ...o });

describe('buildViewModel', () => {
  it('sorts waiting newest first and working by run start newest first, ignoring activity', () => {
    const vm = build([
      sess('w1', { status: 'working', firstSeenAt: NOW - 900, lastActionAt: NOW - 50 }),
      sess('w2', { status: 'working', firstSeenAt: NOW - 800, lastActionAt: NOW - 10 }),
      sess('y1', { lastActionAt: NOW - 500 }), sess('y2', { lastActionAt: NOW - 100 }),
    ]);
    expect(vm.waiting.map(c => c.id)).toEqual(['y2', 'y1']);
    expect(vm.working.map(c => c.id)).toEqual(['w2', 'w1']);
  });

  it('working order does not change when a session acts', () => {
    const at = (a: number, b: number) => build([
      sess('a', { status: 'working', firstSeenAt: 1, lastActionAt: a }), sess('b', { status: 'working', firstSeenAt: 2, lastActionAt: b }),
    ]).working.map(c => c.id);
    expect(at(NOW - 100, NOW - 5)).toEqual(at(NOW - 5, NOW - 100));
  });

  it('a resumed session (newer workingSince) outranks an old one despite older firstSeenAt', () => {
    const vm = build([
      sess('old', { status: 'working', firstSeenAt: 1, workingSince: NOW - 5000 }),
      sess('resumed', { status: 'working', firstSeenAt: 0, workingSince: NOW - 10 }),
      sess('legacy', { status: 'working', firstSeenAt: NOW - 3000 }),
    ]);
    expect(vm.working.map(c => c.id)).toEqual(['resumed', 'legacy', 'old']);
  });

  it('approval and yourturn and ended share waiting', () => {
    const vm = build([sess('a', { status: 'approval' }), sess('b'), sess('c', { status: 'ended' })]);
    expect(vm.waiting.map(c => c.status).sort()).toEqual(['approval', 'ended', 'yourturn']);
    expect(vm.working).toEqual([]);
  });

  it('showEnded false hides ended', () => {
    const vm = build([sess('a'), sess('c', { status: 'ended' })], { settings: { showEnded: false } });
    expect(vm.waiting.map(c => c.id)).toEqual(['a']);
  });

  it('passes the animations setting through', () => {
    expect(build([sess('a')]).animations).toBe(true);
    expect(build([sess('a')], { settings: { animations: false } }).animations).toBe(false);
  });

  it('passes the sweep duration through (default 400)', () => {
    expect(build([sess('a')]).sweepMs).toBe(400);
    expect(build([sess('a')], { settings: { sweepMs: 0 } }).sweepMs).toBe(0);
    expect(build([sess('a')]).sparkle).toBe('ping');
    expect(build([sess('a')], { settings: { sparkle: 'off' } }).sparkle).toBe('off');
  });

  it('done session stays in done when new events arrive', () => {
    const vm = build([sess('a', { status: 'working' })], { panel: { ...panel0, done: { a: 5 } }, info: { a: info({ aiTitle: 'T' }) } });
    expect(vm.working).toEqual([]);
    expect(vm.waiting).toEqual([]);
    expect(vm.done).toEqual([{ id: 'a', title: 'T', branch: undefined, started: '1s ago', startedTitle: expect.stringMatching(/^Started /) }]);
  });

  it('done list is sorted by done timestamp desc and respects doneOpen', () => {
    const vm = build([sess('a'), sess('b')], { panel: { ...panel0, done: { a: 1, b: 2, gone: 9 }, doneSectionOpen: true } });
    expect(vm.done.map(d => d.id)).toEqual(['b', 'a']);
    expect(vm.doneOpen).toBe(true);
  });

  it('context thresholds', () => {
    const at = (pct: number, settings: Partial<Settings> = {}) =>
      build([sess('a')], { info: { a: info({ contextTokens: pct * 2000 }) }, settings }).waiting[0];
    expect(at(69).ctxLevel).toBe('ok');
    expect(at(70).ctxLevel).toBe('warn');
    expect(at(84).ctxLevel).toBe('warn');
    const s = at(85);
    expect(s.ctxLevel).toBe('split');
    expect(s.ctxLabel).toBe('85% · split soon');
    expect(at(74).ctxLabel).toBe('74%');
    expect(at(50, { warnAt: 50 }).ctxLevel).toBe('warn');
    expect(at(74).tokensLabel).toBe('148k / 200k');
  });

  it('unknown context after compact', () => {
    const c = build([sess('a', { contextUnknown: true })], { info: { a: info({ contextTokens: 100000 }) } }).waiting[0];
    expect(c.ctxLevel).toBe('unknown');
    expect(c.ctxLabel).toBe('unknown');
    expect(c.ctxPct).toBeUndefined();
    expect(c.tokensLabel).toBe('— / 200k');
  });

  it('context after compact stays unknown until a usage line newer than the compaction', () => {
    const s = sess('a', { contextUnknown: true, compactedAt: 5000 });
    const ctx = (usageTs?: number) => build([s], { info: { a: info({ contextTokens: 100000, usageTs }) } }).waiting[0];
    expect(ctx(undefined).ctxLevel).toBe('unknown');
    expect(ctx(4000).ctxLevel).toBe('unknown');
    expect(ctx(5000).ctxLevel).toBe('unknown');
    expect(ctx(5001).ctxPct).toBe(50);
    expect(ctx(5001).tokensLabel).toBe('100k / 200k');
  });

  it('uses contextTokensHint when no transcript info', () => {
    const c = build([sess('a', { contextTokensHint: 100000 })]).waiting[0];
    expect(c.ctxLabel).toBe('50%');
  });

  it('1m window from requestedModel suffix', () => {
    expect(contextWindowFor(info({ requestedModel: 'claude-opus-5-5[1m]' }), {})).toBe(1_000_000);
    expect(contextWindowFor(info(), {})).toBe(200_000);
    expect(contextWindowFor(info({ model: 'claude-opus-5-5' }), {})).toBe(1_000_000);
    expect(contextWindowFor(info({ model: 'claude-haiku-5-5' }), {})).toBe(1_000_000);
    expect(contextWindowFor(info({ model: 'claude-sonnet-4-20250514' }), {})).toBe(200_000);
    expect(contextWindowFor(info({ model: 'claude-sonnet-4-5[1m]' }), {})).toBe(1_000_000);
    expect(contextWindowFor(info({ model: 'mystery' }), {}, 300000)).toBe(1_000_000);
    expect(contextWindowFor(undefined, {})).toBe(200_000);
    const c = build([sess('a')], { info: { a: info({ contextTokens: 500000, requestedModel: 'x[1m]' }) } }).waiting[0];
    expect(c.tokensLabel).toBe('500k / 1M');
    expect(c.ctxLabel).toBe('50%');
  });

  it('override map wins', () => {
    expect(contextWindowFor(info({ model: 'claude-opus-5-5', requestedModel: 'claude-opus-5-5[1m]' }), { 'claude-opus-5-5': 500_000 })).toBe(500_000);
  });

  it('title fallback order', () => {
    const t = (s: Partial<SessionState>, i: Partial<TranscriptInfo>) => build([sess('a', s)], { info: { a: info(i) } }).waiting[0].title;
    expect(t({ customTitle: 'S' }, { customTitle: 'C', aiTitle: 'A' })).toBe('S');
    expect(t({}, { customTitle: 'C', aiTitle: 'A' })).toBe('C');
    expect(t({}, { aiTitle: 'A' })).toBe('A');
    expect(t({}, {})).toBe('Untitled session');
  });

  it('model label', () => {
    const m = (s: Partial<SessionState>, i: Partial<TranscriptInfo>) => build([sess('a', s)], { info: { a: info(i) } }).waiting[0].modelLabel;
    expect(m({ effort: 'medium' }, { model: 'claude-opus-5-5' })).toBe('Opus 5.5 · Medium');
    expect(m({}, { model: 'claude-haiku-5-5-20260101[1m]', effort: 'high' })).toBe('Haiku 5.5 · High');
    expect(m({ model: 'claude-opus-5-5' }, {})).toBe('Opus 5.5');
    expect(m({}, { model: 'claude-sonnet-4-20250514' })).toBe('Sonnet 4');
    expect(m({}, { model: 'claude-opus-5-5' })).toBe('Opus 5.5');
    expect(m({}, { model: 'weird-model' })).toBe('weird-model');
    expect(m({}, {})).toBeUndefined();
  });

  it('origin CLI', () => {
    const o = (entrypoint?: string) => build([sess('a')], { info: { a: info({ entrypoint }) } }).waiting[0].origin;
    expect(o('cli')).toBe('CLI');
    expect(o('claude-desktop')).toBe('Desktop');
    expect(o('sdk-ts')).toBe('SDK');
    expect(o('claude-vscode')).toBeUndefined();
    expect(o(undefined)).toBeUndefined();
  });

  it('stale after 30 min', () => {
    const lbl = (last: number, mtime: number) =>
      build([sess('a', { status: 'working', lastActionAt: last })], { info: { a: info({ mtimeMs: mtime }) } }).working[0].statusLabel;
    expect(lbl(NOW - 31 * 60_000, NOW - 31 * 60_000)).toBe('Stale?');
    expect(lbl(NOW - 31 * 60_000, NOW - 60_000)).toBe('Working');
    expect(lbl(NOW - 29 * 60_000, NOW - 29 * 60_000)).toBe('Working');
  });

  it('status labels and background suffix', () => {
    const vm = build([sess('a', { status: 'yourturn', backgroundTasks: 2 }), sess('b', { status: 'approval', pendingTool: 'Bash' })]);
    expect(vm.waiting.find(c => c.id === 'a')!.statusLabel).toBe('Your turn · 2 background');
    const b = vm.waiting.find(c => c.id === 'b')!;
    expect(b.statusLabel).toBe('Needs approval');
    expect(b.pendingTool).toBe('Bash');
  });

  it('subagents sorted, labelled and counted', () => {
    const c = build([sess('a', {
      subagents: [
        { agentId: 'old', agentType: 'Explore', status: 'completed', startedAt: NOW - 200_000, endedAt: NOW - 100_000 },
        { agentId: 'r1', agentType: 'general', status: 'running', startedAt: NOW - 41_000, tokens: 12000 },
        { agentId: 'r2', agentType: 'general', status: 'running', startedAt: NOW - 130_000 },
        { agentId: 'f', agentType: 'x', status: 'failed', startedAt: NOW - 100, endedAt: NOW },
        { agentId: 'h', agentType: 'x', status: 'completed', startedAt: NOW - 3_780_000, endedAt: NOW },
      ],
    })], { panel: { ...panel0, subagentsOpen: { a: true } } }).waiting[0];
    expect(c.subs.map(s => s.id)).toEqual(['r1', 'r2', 'f', 'old', 'h']);
    expect(c.runningSubs).toBe(2);
    expect(c.totalSubs).toBe(5);
    expect(c.subsOpen).toBe(true);
    const r1 = c.subs.find(s => s.id === 'r1')!;
    expect(r1.elapsed).toBe('41s');
    expect(r1.tokensLabel).toBe('12k');
    expect(r1.statusLabel).toBe('Running');
    expect(c.subs.find(s => s.id === 'r2')!.elapsed).toBe('2m 10s');
    expect(c.subs.find(s => s.id === 'h')!.elapsed).toBe('1h 3m');
    expect(c.subs.find(s => s.id === 'old')!.elapsed).toBe('1m 40s');
  });

  it('marks active card and empty flag', () => {
    const vm = build([sess('a'), sess('b')], { activeId: 'b' });
    expect(vm.waiting.find(c => c.id === 'b')!.active).toBe(true);
    expect(vm.waiting.find(c => c.id === 'a')!.active).toBe(false);
    expect(vm.empty).toBe(false);
    expect(build([]).empty).toBe(true);
    expect(build([sess('h', { hidden: true })]).empty).toBe(true);
  });
});

describe('window bump', () => {
  it('tokens above window bump to 1M', () => {
    const c = build([sess('a')], { info: { a: info({ model: 'mystery', contextTokens: 300000 }) } }).waiting[0];
    expect(c.tokensLabel).toBe('300k / 1M');
    expect(c.ctxPct).toBe(30);
  });
});

describe('formatters', () => {
  it('formatStarted: relative under 24h, dd.mm.yyyy after', () => {
    const now = new Date(2026, 10, 6, 15).getTime();
    expect(formatStarted(now - 2 * 3_600_000, now)).toBe('2h ago');
    expect(formatStarted(new Date(2026, 10, 1, 9).getTime(), now)).toBe('01.11.2026');
  });

  it('formatAgo table', () => {
    expect(formatAgo(12_000)).toBe('12s ago');
    expect(formatAgo(2 * 60_000)).toBe('2m ago');
    expect(formatAgo(3 * 3_600_000)).toBe('3h ago');
    expect(formatAgo(26 * 3_600_000)).toBe('yesterday');
    const now = new Date(2026, 10, 6, 12).getTime();
    expect(formatAgo(now - new Date(2026, 10, 4, 12).getTime(), now)).toBe('Nov 4');
  });

  it('formatTokens', () => {
    expect(formatTokens(148000)).toBe('148k');
    expect(formatTokens(1_000_000)).toBe('1M');
    expect(formatTokens(200000)).toBe('200k');
    expect(formatTokens(900)).toBe('900');
  });
});

describe('CardVM.unread', () => {
  it('is true for a waiting session that was never seen', () => {
    expect(build([sess('a', { waitingSince: 10 })]).waiting[0].unread).toBe(true);
  });
  it('is false once seen at waitingSince', () => {
    const vm = build([sess('a', { waitingSince: 10 })], { panel: { ...panel0, seen: { a: 10 } } });
    expect(vm.waiting[0].unread).toBe(false);
  });
  it('seenBaseline hides old waiting sessions without a seen entry', () => {
    const p = { ...panel0, seenBaseline: 50 };
    expect(build([sess('a', { waitingSince: 10 })], { panel: p }).waiting[0].unread).toBe(false);
    expect(build([sess('a', { waitingSince: 60 })], { panel: p }).waiting[0].unread).toBe(true);
  });
  it('an explicit seen entry takes precedence over the baseline', () => {
    const p = { ...panel0, seenBaseline: 50, seen: { a: 5 } };
    expect(build([sess('a', { waitingSince: 10 })], { panel: p }).waiting[0].unread).toBe(true);
  });
  it('is false for a working session', () => {
    expect(build([sess('a', { status: 'working', waitingSince: 10 })]).working[0].unread).toBe(false);
  });
});

describe('recency grouping', () => {
  const W = 120 * 60_000;
  const rec = (sessions: SessionState[], settings: Partial<Settings> = {}, panel?: PanelStateV1) =>
    build(sessions, { settings: { grouping: 'recency', ...settings }, panel });
  const ids = (vm: ReturnType<typeof build>, key: string) => vm.groups.find(g => g.key === key)?.cards.map(c => c.id);

  it('splits into current (by created desc) and stale (by activity desc)', () => {
    const vm = rec([
      sess('old1', { firstSeenAt: NOW - 5 * W, lastActionAt: NOW - 3 * W }),
      sess('a', { firstSeenAt: NOW - 3000, lastActionAt: NOW - 10 }),
      sess('w', { status: 'working', firstSeenAt: NOW - 2000 }),
      sess('old2', { firstSeenAt: NOW - 9 * W, lastActionAt: NOW - 2 * W }),
      sess('b', { status: 'approval', firstSeenAt: NOW - 1000 }),
    ]);
    expect(vm.groups.map(g => [g.key, g.title])).toEqual([['current', 'CURRENT'], ['stale', 'STALE']]);
    expect(ids(vm, 'current')).toEqual(['b', 'w', 'a']);
    expect(ids(vm, 'stale')).toEqual(['old2', 'old1']);
  });

  it('createdAsc reverses current', () => {
    const vm = rec([sess('a', { firstSeenAt: NOW - 3000 }), sess('b', { firstSeenAt: NOW - 1000 })], { recencySort: 'createdAsc' });
    expect(ids(vm, 'current')).toEqual(['a', 'b']);
  });

  it('window boundary is inclusive', () => {
    const vm = rec([sess('in', { lastActionAt: NOW - W }), sess('out', { lastActionAt: NOW - W - 1 })]);
    expect(ids(vm, 'current')).toEqual(['in']);
    expect(ids(vm, 'stale')).toEqual(['out']);
  });

  it('honours a custom window and falls back to 120 for invalid ones', () => {
    const s = [sess('a', { lastActionAt: NOW - 30 * 60_000 })];
    expect(ids(rec(s, { recencyWindowMinutes: 10 }), 'stale')).toEqual(['a']);
    expect(ids(rec(s, { recencyWindowMinutes: 0 }), 'current')).toEqual(['a']);
    expect(ids(rec(s, { recencyWindowMinutes: NaN }), 'current')).toEqual(['a']);
  });

  it('a working session stays current however old its last action', () => {
    expect(ids(rec([sess('w', { status: 'working', lastActionAt: NOW - 10 * W })]), 'current')).toEqual(['w']);
  });

  it('a stale session that starts working returns to its created slot', () => {
    const base = [sess('a', { firstSeenAt: NOW - 3000 }), sess('c', { firstSeenAt: NOW - 1000 })];
    const vm = rec([...base, sess('b', { status: 'working', firstSeenAt: NOW - 2000, lastActionAt: NOW - 5 * W })]);
    expect(ids(vm, 'current')).toEqual(['c', 'b', 'a']);
  });

  it('ended sessions go to stale, or nowhere with showEnded off', () => {
    const s = [sess('e', { status: 'ended' }), sess('a')];
    expect(ids(rec(s), 'stale')).toEqual(['e']);
    const off = rec(s, { showEnded: false });
    expect(ids(off, 'current')).toEqual(['a']);
    expect(off.groups.flatMap(g => g.cards).map(c => c.id)).toEqual(['a']);
  });

  it('a status change does not reorder current', () => {
    const at = (st: SessionState['status']) => ids(rec([
      sess('a', { firstSeenAt: NOW - 3000 }), sess('b', { status: st, firstSeenAt: NOW - 2000 }), sess('c', { firstSeenAt: NOW - 1000 }),
    ]), 'current');
    expect(at('working')).toEqual(at('yourturn'));
  });

  it('waiting lists non-working cards in display order, current then stale', () => {
    const vm = rec([
      sess('old', { lastActionAt: NOW - 2 * W }), sess('a', { firstSeenAt: NOW - 3000 }),
      sess('w', { status: 'working', firstSeenAt: NOW - 2000 }), sess('b', { firstSeenAt: NOW - 1000 }),
    ]);
    expect(vm.waiting.map(c => c.id)).toEqual(['b', 'a', 'old']);
    expect(vm.working.map(c => c.id)).toEqual(['w']);
  });

  it('stale is collapsible, open by default, closed when persisted so', () => {
    const s = [sess('old', { lastActionAt: NOW - 2 * W })];
    const g = (p?: PanelStateV1) => rec(s, {}, p).groups.find(x => x.key === 'stale')!;
    expect(g()).toMatchObject({ collapsible: true, open: true });
    expect(g({ ...panel0, staleSectionClosed: true }).open).toBe(false);
  });

  it('status mode keeps the two status groups', () => {
    const vm = build([sess('w', { status: 'working' }), sess('y')]);
    expect(vm.groups.map(g => [g.key, g.title, g.collapsible])).toEqual([['waiting', 'WAITING ON YOU', false], ['working', 'WORKING', false]]);
    expect(vm.groups[0].cards).toEqual(vm.waiting);
    expect(vm.groups[1].cards).toEqual(vm.working);
  });

  it('defaults to recency', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ grouping: 'recency', recencyWindowMinutes: 120, recencySort: 'createdDesc' });
  });
});
