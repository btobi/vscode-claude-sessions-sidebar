import * as fs from 'node:fs';
import * as path from 'node:path';
import { eventsDir } from '../paths';
import type { EventLine, SessionState, SessionStatus } from '../types';
import { Emitter, type Disposable } from '../util/emitter';
import { isAlive as defaultIsAlive, markDead } from './liveness';
import { applyEvent, foldEvents } from './reducer';
import { belongsToWorkspace } from './workspaceFilter';

const DAY_MS = 86_400_000;
/** Coalescing window: at most 4 change events per second. */
const COALESCE_MS = 250;

export interface StatusChange { sessionId: string; from: SessionStatus | undefined; to: SessionStatus }

export interface SessionStoreOptions {
  isAlive?: (pid: number | undefined) => boolean;
  eventsDir?: string;
  platform?: NodeJS.Platform;
}

/** Per-session bookkeeping needed to re-fold when lines arrive out of order. */
interface Track {
  /** Every line ingested since the last reset, in arrival order. Bounded by event-file retention. */
  raw: EventLine[];
  /** Newest ts applied so far. */
  maxTs: number;
  /** Time markDead was applied; cleared once an event newer than it arrives. */
  deadAt?: number;
}

export class SessionStore implements Disposable {
  private sessions = new Map<string, SessionState>();
  private tracks = new Map<string, Track>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly changeEmitter = new Emitter<void>();
  private readonly statusEmitter = new Emitter<StatusChange>();

  /** Coalesced (<= 4/s) notification that `all()` may have changed. */
  readonly onDidChange = this.changeEmitter.event;
  /** Fires synchronously for every status transition, including a session's first appearance. */
  readonly onDidChangeStatus = this.statusEmitter.event;

  constructor(private readonly folders: () => string[], private readonly opts: SessionStoreOptions = {}) {}

  /**
   * Applies `lines` to session `sid`. Lines older than what was already applied trigger a full re-fold
   * of the session's raw lines. `reset` drops everything known about `sid` first (file truncated/rotated).
   */
  ingest(sid: string, lines: EventLine[], reset = false): void {
    const fresh = lines.filter(l => l.v === 1).map(l => (l.sid === sid ? l : { ...l, sid }));
    const prev = this.sessions.get(sid);
    if (reset) this.tracks.delete(sid);
    if (!fresh.length && !reset) return;

    let t = this.tracks.get(sid);
    const outOfOrder = t !== undefined && fresh.some(l => l.ts < t!.maxTs);
    if (!t) { t = { raw: [], maxTs: -Infinity }; this.tracks.set(sid, t); }
    t.raw.push(...fresh);

    let next: SessionState | undefined;
    if (reset || outOfOrder || prev === undefined) {
      next = t.raw.length ? foldEvents(t.raw).get(sid) : undefined;
    } else {
      const sorted = fresh.map((l, i) => ({ l, i })).sort((a, b) => a.l.ts - b.l.ts || a.i - b.i);
      next = prev;
      for (const { l } of sorted) next = applyEvent(next, l);
    }
    for (const l of fresh) t.maxTs = Math.max(t.maxTs, l.ts);

    // A session marked lost stays lost until an event newer than the markDead time shows up.
    if (next && t.deadAt !== undefined) {
      if (t.maxTs > t.deadAt) t.deadAt = undefined;
      else next = markDead(next, t.deadAt);
    }

    if (next) {
      this.commit(sid, prev, next);
    } else {
      this.tracks.delete(sid);
      if (this.sessions.delete(sid)) this.scheduleChange();
    }
  }

  /** Sessions of the current workspace folders, `hidden` excluded. */
  all(): SessionState[] {
    const folders = this.folders();
    return [...this.sessions.values()].filter(s => !s.hidden && belongsToWorkspace(s, folders, this.opts.platform));
  }

  get(sid: string): SessionState | undefined { return this.sessions.get(sid); }

  /** Schedule a change event without a state change, e.g. after the workspace folders changed. */
  refresh(): void { this.scheduleChange(); }

  livenessTick(now: number): void {
    const alive = this.opts.isAlive ?? ((pid: number | undefined) => defaultIsAlive(pid));
    for (const [sid, s] of this.sessions) {
      if (s.status === 'ended' || alive(s.ppid)) continue;
      const t = this.tracks.get(sid);
      if (t) t.deadAt = now;
      this.commit(sid, s, markDead(s, now));
    }
  }

  /** Deletes `*.jsonl` event files whose mtime is older than `retentionDays`, and forgets those sessions. */
  async prune(retentionDays: number): Promise<string[]> {
    const dir = this.opts.eventsDir ?? eventsDir();
    const cutoff = Date.now() - retentionDays * DAY_MS;
    let names: string[];
    try {
      names = (await fs.promises.readdir(dir)).filter(n => n.endsWith('.jsonl'));
    } catch {
      return [];
    }
    const removed: string[] = [];
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        if ((await fs.promises.stat(file)).mtimeMs >= cutoff) continue;
        await fs.promises.rm(file, { force: true });
        removed.push(name.slice(0, -'.jsonl'.length));
      } catch { /* vanished or unreadable: skip */ }
    }
    let changed = false;
    for (const sid of removed) {
      this.tracks.delete(sid);
      changed = this.sessions.delete(sid) || changed;
    }
    if (changed) this.scheduleChange();
    return removed;
  }

  /** Deletes `sid`'s event file (best effort) and forgets the session. New hook events bring it back. */
  async forget(sid: string): Promise<void> {
    const dir = this.opts.eventsDir ?? eventsDir();
    try {
      await fs.promises.rm(path.join(dir, `${sid}.jsonl`), { force: true });
    } catch { /* unremovable: still forget it in memory */ }
    this.tracks.delete(sid);
    if (this.sessions.delete(sid)) this.scheduleChange();
  }

  /**
   * Forgets every ended session (any workspace, hidden included) that has no transcript or whose transcript is gone:
   * it can never be opened again. Running sessions are kept even without a transcript, which is written lazily.
   */
  async forgetOrphans(exists: (p: string) => boolean): Promise<string[]> {
    const forgotten: string[] = [];
    for (const sid of [...this.sessions.keys()]) if (await this.forgetIfOrphan(sid, exists)) forgotten.push(sid);
    return forgotten;
  }

  /** Forgets `sid` only if it is an orphan right now (re-checked per session: events may revive it mid-sweep). */
  async forgetIfOrphan(sid: string, exists: (p: string) => boolean): Promise<boolean> {
    const s = this.sessions.get(sid);
    if (s?.status !== 'ended' || (s.transcriptPath && exists(s.transcriptPath))) return false;
    await this.forget(sid);
    return true;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.changeEmitter.dispose();
    this.statusEmitter.dispose();
  }

  private commit(sid: string, prev: SessionState | undefined, next: SessionState): void {
    this.sessions.set(sid, next);
    if (prev?.status !== next.status) this.statusEmitter.fire({ sessionId: sid, from: prev?.status, to: next.status });
    this.scheduleChange();
  }

  private scheduleChange(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.changeEmitter.fire();
    }, COALESCE_MS);
  }
}
