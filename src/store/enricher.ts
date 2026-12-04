import * as fs from 'node:fs';
import type { SessionState, SubagentState, TranscriptInfo } from '../types';
import { clearPending } from './reducer';
import { Emitter, type Disposable } from '../util/emitter';
import { readTranscriptInfo } from '../transcript/transcript';
import { readSubagentDetails, subagentDir, type SubagentDetails } from '../transcript/subagents';

/** `firstRead`: no info is held for this session yet, so the scan should also look for an older custom title. */
type ReadInfo = (file: string, opts: { firstRead: boolean }) => Promise<TranscriptInfo | undefined>;
type ReadSub = (dir: string, agentId: string) => Promise<SubagentDetails>;
/** mtime of a file in ms, or undefined when it cannot be stat'ed. */
type StatMtime = (file: string) => Promise<number | undefined>;

export interface EnricherDeps {
  statMtime?: StatMtime;
  log?: (msg: string) => void;
}

const defaultStatMtime: StatMtime = async f => {
  try { return (await fs.promises.stat(f)).mtimeMs; } catch { return undefined; }
};

/**
 * Reads context, title, branch and subagent details from transcripts, at most
 * once per `debounceMs` per session. The transcript is only re-read when its mtime
 * changed; a subagent only while it runs, when it is new, or when its status changed.
 * Results are kept in memory only.
 */
export class Enricher implements Disposable {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly latest = new Map<string, SessionState>();
  private readonly infos = new Map<string, TranscriptInfo>();
  private readonly mtimes = new Map<string, number>();
  private readonly subs = new Map<string, Map<string, SubagentDetails>>();
  /** Subagent status at the time its details were last read, per session. */
  private readonly subStatus = new Map<string, Map<string, SubagentState['status']>>();
  private readonly changed = new Emitter<void>();
  private readonly statMtime: StatMtime;
  private readonly log: (msg: string) => void;
  private readonly read: ReadInfo;
  private disposed = false;
  readonly onDidChange = this.changed.event;

  constructor(
    read?: ReadInfo,
    private readonly readSub: ReadSub = readSubagentDetails,
    private readonly debounceMs = 2000,
    deps: EnricherDeps = {},
  ) {
    this.statMtime = deps.statMtime ?? defaultStatMtime;
    this.log = deps.log ?? (() => {});
    this.read = read ?? ((file, { firstRead }) => readTranscriptInfo(file, this.log, { requireCustomTitle: firstRead }));
  }

  request(s: SessionState): void {
    if (this.disposed || !s.transcriptPath) return;
    this.latest.set(s.sessionId, s);
    if (this.timers.has(s.sessionId)) return;
    this.timers.set(s.sessionId, setTimeout(() => {
      this.timers.delete(s.sessionId);
      void this.refresh(s.sessionId);
    }, this.debounceMs));
  }

  /** Forgets everything about sessions not in `ids` and cancels their pending reads. */
  retain(ids: Set<string>): void {
    for (const [sid, t] of this.timers) if (!ids.has(sid)) { clearTimeout(t); this.timers.delete(sid); }
    for (const m of [this.latest, this.infos, this.mtimes, this.subs, this.subStatus] as Map<string, unknown>[]) {
      for (const sid of [...m.keys()]) if (!ids.has(sid)) m.delete(sid);
    }
  }

  info(): Map<string, TranscriptInfo> { return this.infos; }

  subDetails(sid: string): Map<string, SubagentDetails> { return this.subs.get(sid) ?? new Map(); }

  private async refresh(sid: string): Promise<void> {
    const s = this.latest.get(sid);
    if (!s?.transcriptPath || this.disposed) return;
    try {
      let changed = false;
      const mtime = await this.statMtime(s.transcriptPath);
      if (mtime === undefined || mtime !== this.mtimes.get(sid)) {
        const prev = this.infos.get(sid);
        const info = await this.read(s.transcriptPath, { firstRead: prev === undefined });
        if (this.disposed || !this.latest.has(sid)) return; // retained away meanwhile
        if (info) {
          // Later reads stop before an older custom-title line; keep the one found earlier.
          const customTitle = info.customTitle ?? prev?.customTitle;
          this.infos.set(sid, customTitle === info.customTitle ? info : { ...info, customTitle });
          changed = true;
        }
        if (mtime !== undefined) this.mtimes.set(sid, mtime); else this.mtimes.delete(sid);
      }
      const known = this.subStatus.get(sid);
      const stale = s.subagents.filter(a => a.status === 'running' || known?.get(a.agentId) !== a.status);
      if (stale.length) {
        const dir = subagentDir(s.transcriptPath, sid);
        const details = new Map(this.subs.get(sid));
        const statuses = new Map(known);
        for (const a of stale) {
          details.set(a.agentId, await this.readSub(dir, a.agentId));
          statuses.set(a.agentId, a.status);
        }
        if (this.disposed || !this.latest.has(sid)) return;
        this.subs.set(sid, details);
        this.subStatus.set(sid, statuses);
        changed = true;
      }
      if (changed) this.changed.fire();
    } catch (e) {
      this.log(`enrich ${sid.slice(0, 8)} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.changed.dispose();
  }
}

/**
 * Sessions whose enrichment-relevant state (last action, status, subagent count) differs from
 * `prev`, plus the snapshot to keep for the next call. Sessions missing from `sessions` drop out.
 */
export function sessionsToEnrich(prev: ReadonlyMap<string, string>, sessions: SessionState[]): { changed: SessionState[]; next: Map<string, string> } {
  const next = new Map<string, string>();
  const changed: SessionState[] = [];
  for (const s of sessions) {
    const key = `${s.lastActionAt}|${s.status}|${s.subagents.length}`;
    next.set(s.sessionId, key);
    if (prev.get(s.sessionId) !== key) changed.push(s);
  }
  return { changed, next };
}

/**
 * Sessions whose transcripts may change without a hook event (ai-title, running subagents' tokens),
 * so they are polled on the periodic tick; the Enricher's mtime check keeps that cheap.
 */
export function needsPeriodicEnrich(s: SessionState): boolean {
  return s.status === 'working' || s.status === 'approval' || s.subagents.some(a => a.status === 'running');
}

/** Hooks of work that finished just before the interrupt can be stamped slightly after it. */
export const INTERRUPT_GRACE_MS = 1000;

/**
 * Claude Code fires no hook when the user interrupts a turn (Esc), so the hook-derived status stays
 * working/approval. An interrupt marker in the transcript ends the turn when it is newer than the last
 * prompt (strict: a queued prompt is submitted right after Esc) and not clearly older than the last
 * hook event (later activity, e.g. a background wake-up, means work resumed).
 * Returns `s` unchanged when it does not apply.
 */
export function applyInterrupt(s: SessionState, info: TranscriptInfo | undefined): SessionState {
  const at = info?.interruptTs;
  if (at === undefined || (s.status !== 'working' && s.status !== 'approval')) return s;
  if ((s.promptAt !== undefined && at <= s.promptAt) || at < s.lastActionAt - INTERRUPT_GRACE_MS) return s;
  const out: SessionState = { ...s, status: 'yourturn', waitingSince: s.status === 'approval' ? s.waitingSince ?? at : at };
  clearPending(out);
  return out;
}

/** Returns a copy of `s` with transcript-derived subagent fields merged in by agentId. */
export function mergeSubagentDetails(s: SessionState, details: Map<string, SubagentDetails>): SessionState {
  if (!details.size) return s;
  return {
    ...s,
    subagents: s.subagents.map(a => {
      const d = details.get(a.agentId);
      return d ? { ...a, ...d, agentType: d.agentType ?? a.agentType } : a;
    }),
  };
}
