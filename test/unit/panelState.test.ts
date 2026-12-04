import { describe, it, expect } from 'vitest';
import { PanelState } from '../../src/panelState';

function memento() {
  const m = new Map<string, unknown>();
  return {
    m,
    get<T>(k: string): T | undefined { return m.get(k) as T | undefined; },
    update(k: string, v: unknown) { m.set(k, v); return Promise.resolve(); },
  };
}

describe('PanelState', () => {
  it('markDone/restore round-trip', async () => {
    const p = new PanelState(memento());
    expect(p.get()).toEqual({ v: 1, done: {}, subagentsOpen: {}, doneSectionOpen: false, seen: {} });
    await p.markDone('a', 100);
    expect(p.get().done).toEqual({ a: 100 });
    await p.restore('a');
    expect(p.get().done).toEqual({});
  });

  it('persists under claudeSessions.state.v1', async () => {
    const mem = memento();
    const p = new PanelState(mem);
    await p.markDone('a', 5);
    await p.toggleSubagents('a');
    await p.toggleDoneSection();
    expect(mem.m.get('claudeSessions.state.v1')).toEqual({ v: 1, done: { a: 5 }, subagentsOpen: { a: true }, doneSectionOpen: true, seen: { a: 5 } });
    expect(new PanelState(mem).get().doneSectionOpen).toBe(true);
    await p.toggleSubagents('a');
    expect(p.get().subagentsOpen).toEqual({});
  });

  it('toggleStaleSection persists only the closed state', async () => {
    const mem = memento();
    const p = new PanelState(mem);
    await p.toggleStaleSection();
    expect(new PanelState(mem).get().staleSectionClosed).toBe(true);
    await p.toggleStaleSection();
    expect('staleSectionClosed' in p.get()).toBe(false);
  });

  it('prune drops unknown ids', async () => {
    const p = new PanelState(memento());
    await p.markDone('a', 1); await p.markDone('b', 2); await p.toggleSubagents('b');
    await p.prune(new Set(['a']));
    expect(p.get().done).toEqual({ a: 1 });
    expect(p.get().subagentsOpen).toEqual({});
  });

  it('get() on empty memento has seen {}', () => {
    expect(new PanelState(memento()).get().seen).toEqual({});
  });

  it('markSeen stores the timestamp and survives other saves', async () => {
    const p = new PanelState(memento());
    await p.markSeen('a', 100);
    await p.toggleDoneSection();
    expect(p.get().seen).toEqual({ a: 100 });
  });

  it('markSeen is visible synchronously', () => {
    const p = new PanelState(memento());
    void p.markSeen('a', 100);
    expect(p.get().seen.a).toBe(100);
  });

  it('memento from the previous build (no seen) loads and keeps done', () => {
    const mem = memento();
    mem.m.set('claudeSessions.state.v1', { v: 1, done: { x: 5 }, subagentsOpen: {}, doneSectionOpen: false });
    const s = new PanelState(mem).get();
    expect(s.done.x).toBe(5);
    expect(s.seen).toEqual({});
  });

  it('markDone also marks seen; restore keeps seen', async () => {
    const p = new PanelState(memento());
    await p.markDone('a', 200);
    expect(p.get().seen.a).toBe(200);
    await p.restore('a');
    expect(p.get().seen.a).toBe(200);
  });

  it('markSeen drops entries older than 90 days', async () => {
    const mem = memento();
    mem.m.set('claudeSessions.state.v1', { v: 1, done: {}, subagentsOpen: {}, doneSectionOpen: false, seen: { old: 0 } });
    const p = new PanelState(mem);
    await p.markSeen('a', 91 * 86_400_000);
    expect(p.get().seen).toEqual({ a: 91 * 86_400_000 });
  });

  it('ensureSeenBaseline sets it once and does not overwrite', async () => {
    const p = new PanelState(memento());
    expect(p.get().seenBaseline).toBeUndefined();
    await p.ensureSeenBaseline(100);
    await p.ensureSeenBaseline(200);
    expect(p.get().seenBaseline).toBe(100);
  });
  it('seenBaseline survives other saves', async () => {
    const p = new PanelState(memento());
    await p.ensureSeenBaseline(100);
    await p.markSeen('a', 150);
    await p.markDone('b', 160);
    await p.toggleDoneSection();
    await p.restore('b');
    await p.prune(new Set());
    expect(p.get().seenBaseline).toBe(100);
  });
  it('ensureSeenBaseline is visible synchronously', () => {
    const p = new PanelState(memento());
    void p.ensureSeenBaseline(100);
    expect(p.get().seenBaseline).toBe(100);
  });
  it('old memento without seenBaseline loads with undefined', () => {
    const mem = memento();
    mem.m.set('claudeSessions.state.v1', { v: 1, done: {}, subagentsOpen: {}, doneSectionOpen: false, seen: {} });
    expect(new PanelState(mem).get().seenBaseline).toBeUndefined();
  });
});
