export interface PanelStateV1 { v: 1; done: Record<string, number>; subagentsOpen: Record<string, boolean>; doneSectionOpen: boolean; seen: Record<string, number>; seenBaseline?: number;
  /** Stale section (recency grouping) is open unless this is set. */
  staleSectionClosed?: true }

export interface MementoLike {
  get<T>(k: string): T | undefined;
  update(k: string, v: unknown): Thenable<void>;
}

export const PANEL_STATE_KEY = 'claudeSessions.state.v1';

function fresh(): PanelStateV1 { return { v: 1, done: {}, subagentsOpen: {}, doneSectionOpen: false, seen: {} }; }

/** Persisted panel UI state (done set, open subagent lists, done section) in one versioned memento key. */
export class PanelState {
  constructor(private readonly memento: MementoLike) {}

  get(): PanelStateV1 {
    const raw = this.memento.get<PanelStateV1>(PANEL_STATE_KEY);
    if (!raw || raw.v !== 1) return fresh();
    const seen: Record<string, number> = {};
    const rs: unknown = (raw as { seen?: unknown }).seen;
    if (rs && typeof rs === 'object') for (const [k, v] of Object.entries(rs)) if (typeof v === 'number' && Number.isFinite(v)) seen[k] = v;
    const out: PanelStateV1 = { v: 1, done: { ...raw.done }, subagentsOpen: { ...raw.subagentsOpen }, doneSectionOpen: !!raw.doneSectionOpen, seen };
    const sb: unknown = (raw as { seenBaseline?: unknown }).seenBaseline;
    if (typeof sb === 'number' && Number.isFinite(sb)) out.seenBaseline = sb;
    if ((raw as { staleSectionClosed?: unknown }).staleSectionClosed === true) out.staleSectionClosed = true;
    return out;
  }

  private async save(s: PanelStateV1): Promise<void> { await this.memento.update(PANEL_STATE_KEY, s); }

  async markDone(id: string, now: number): Promise<void> {
    const s = this.get(); s.done[id] = now; s.seen[id] = now; await this.save(s);
  }

  /** Records when a session's current state was seen. Calls memento.update synchronously so get() reflects it immediately. */
  markSeen(id: string, now: number): Promise<void> {
    const s = this.get();
    s.seen[id] = now;
    for (const k of Object.keys(s.seen)) if (now - s.seen[k] > 90 * 24 * 3600 * 1000) delete s.seen[k];
    return this.save(s);
  }

  /** Sets the "seen everything before this" baseline once, so history replayed on first run is not unread. Synchronous memento write. */
  ensureSeenBaseline(now: number): Promise<void> {
    const s = this.get();
    if (s.seenBaseline !== undefined) return Promise.resolve();
    s.seenBaseline = now;
    return this.save(s);
  }

  async restore(id: string): Promise<void> {
    const s = this.get(); delete s.done[id]; await this.save(s);
  }

  async toggleSubagents(id: string): Promise<void> {
    const s = this.get();
    if (s.subagentsOpen[id]) delete s.subagentsOpen[id]; else s.subagentsOpen[id] = true;
    await this.save(s);
  }

  async toggleDoneSection(): Promise<void> {
    const s = this.get(); s.doneSectionOpen = !s.doneSectionOpen; await this.save(s);
  }

  async toggleStaleSection(): Promise<void> {
    const s = this.get();
    if (s.staleSectionClosed) delete s.staleSectionClosed; else s.staleSectionClosed = true;
    await this.save(s);
  }

  async prune(knownIds: Set<string>): Promise<void> {
    const s = this.get();
    let changed = false;
    for (const id of Object.keys(s.done)) if (!knownIds.has(id)) { delete s.done[id]; changed = true; }
    for (const id of Object.keys(s.subagentsOpen)) if (!knownIds.has(id)) { delete s.subagentsOpen[id]; changed = true; }
    if (changed) await this.save(s);
  }
}
