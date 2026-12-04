import { DEFAULT_SETTINGS } from './types';
import type { Settings, SessionState, SparkleStyle, SubagentState, TranscriptInfo } from './types';
import type { PanelStateV1 } from './panelState';
import { isUnread } from './seen';

export type CtxLevel = 'ok' | 'warn' | 'split' | 'unknown';
export interface SubVM { id: string; name: string; status: 'running' | 'completed' | 'failed'; statusLabel: string; desc?: string; model?: string; tokensLabel?: string; elapsed: string }
export interface CardVM {
  id: string; title: string; branch?: string; status: 'approval' | 'yourturn' | 'working' | 'ended';
  statusLabel: string;
  ago: string; lastActionAt: number; ctxPct?: number; ctxLevel: CtxLevel; ctxLabel: string; tokensLabel: string;
  modelLabel?: string; origin?: 'CLI' | 'Desktop' | 'SDK'; pendingTool?: string;
  active: boolean; subs: SubVM[]; runningSubs: number; totalSubs: number; subsOpen: boolean; unread: boolean;
}
export type GroupKey = 'waiting' | 'working' | 'current' | 'stale';
/** One section of cards as shown on screen, in display order. */
export interface GroupVM { key: GroupKey; title: string; cards: CardVM[]; collapsible: boolean; open: boolean }
import type { Health } from './health';
export type { Health };
export interface ViewModel {
  /** Card sections in display order (depends on the grouping setting). */
  groups: GroupVM[];
  /** Status views across all groups, in display order: non-working cards / working cards. */
  waiting: CardVM[]; working: CardVM[]; done: { id: string; title: string; branch?: string; started: string; startedTitle: string }[];
  doneOpen: boolean; compact: boolean; animations: boolean; sweepMs: number; sparkle: SparkleStyle; health: Health; activeId?: string; empty: boolean;
  keys: { next: string; nextWaiting: string; markDone: string };
}

const STALE_MS = 30 * 60_000;
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/**
 * Elapsed milliseconds -> '12s ago' | '2m ago' | '3h ago' | 'yesterday' | 'Nov 4'.
 * The date form (>= 48 h) needs the current epoch `now` to compute the event day; without it falls back to '<n>d ago'.
 */
export function formatAgo(ms: number, now?: number): string {
  const e = Math.max(0, ms);
  if (e < MIN) return `${Math.floor(e / 1000)}s ago`;
  if (e < HOUR) return `${Math.floor(e / MIN)}m ago`;
  if (e < DAY) return `${Math.floor(e / HOUR)}h ago`;
  if (e < 2 * DAY) return 'yesterday';
  if (now === undefined) return `${Math.floor(e / DAY)}d ago`;
  return new Date(now - e).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Session start for the Done list: relative under 24 h ('2h ago'), otherwise a date ('01.11.2026'). */
export function formatStarted(startedAt: number, now: number): string {
  if (now - startedAt < DAY) return formatAgo(now - startedAt);
  return new Date(startedAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

export function contextWindowFor(info: TranscriptInfo | undefined, overrides: Record<string, number>, tokens?: number): number {
  const m = info?.model, r = info?.requestedModel;
  let w: number;
  if (m !== undefined && overrides[m] !== undefined) w = overrides[m];
  else if (r !== undefined && overrides[r] !== undefined) w = overrides[r];
  else if (r?.endsWith('[1m]') || m?.endsWith('[1m]')) w = 1_000_000;
  else if ([m, r].some(x => x !== undefined && /^claude-(fable|opus|sonnet|haiku)-5(-|$)/.test(x))) w = 1_000_000;
  else w = 200_000;
  return tokens !== undefined && tokens > w ? 1_000_000 : w;
}

/** claude-<family>-<major>[-<minor 1-2 digits>][-date][[1m]] -> 'Family major[.minor]'; anything else verbatim. */
function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(id);
  if (!m) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function originOf(entrypoint?: string): CardVM['origin'] {
  if (entrypoint === 'cli') return 'CLI';
  if (entrypoint === 'claude-desktop') return 'Desktop';
  if (entrypoint?.startsWith('sdk-')) return 'SDK';
  return undefined;
}

const STATUS_LABEL: Record<SessionState['status'], string> = { approval: 'Needs approval', yourturn: 'Your turn', working: 'Working', ended: 'Ended' };
const SUB_LABEL: Record<SubagentState['status'], string> = { running: 'Running', completed: 'Completed', failed: 'Failed' };

function subVM(s: SubagentState, now: number): SubVM {
  return {
    id: s.agentId, name: s.agentType, status: s.status, statusLabel: SUB_LABEL[s.status], desc: s.description, model: s.model,
    tokensLabel: s.tokens !== undefined ? formatTokens(s.tokens) : undefined,
    elapsed: formatElapsed((s.endedAt ?? now) - s.startedAt),
  };
}

function titleOf(s: SessionState, info: TranscriptInfo | undefined): string {
  return s.customTitle ?? info?.customTitle ?? info?.aiTitle ?? 'Untitled session';
}

function cardVM(s: SessionState, info: TranscriptInfo | undefined, panel: PanelStateV1, settings: Settings, activeId: string | undefined, now: number): CardVM {
  const tokens = info?.contextTokens ?? s.contextTokensHint;
  const window = contextWindowFor(info, settings.contextWindows, tokens);
  // After a compaction the context is known again only from a usage line written after it.
  const freshAfterCompact = info?.usageTs !== undefined && s.compactedAt !== undefined && info.usageTs > s.compactedAt;
  const known = tokens !== undefined && (!s.contextUnknown || freshAfterCompact);
  const pct = known ? Math.round((tokens / window) * 100) : undefined;
  const ctxLevel: CtxLevel = pct === undefined ? 'unknown' : pct >= settings.splitAt ? 'split' : pct >= settings.warnAt ? 'warn' : 'ok';
  const stale = s.status === 'working' && now - Math.max(s.lastActionAt, info?.mtimeMs ?? 0) > STALE_MS;
  let statusLabel = stale ? 'Stale?' : STATUS_LABEL[s.status];
  if (s.status === 'yourturn' && s.backgroundTasks > 0) statusLabel += ` · ${s.backgroundTasks} background`;
  const model = info?.model ?? s.model;
  const effort = s.effort ?? info?.effort;
  const modelLabel = model ? modelName(model) + (effort ? ` · ${cap(effort)}` : '') : undefined;
  const subs = [...s.subagents]
    .sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1) || b.startedAt - a.startedAt)
    .map(x => subVM(x, now));
  return {
    id: s.sessionId, title: titleOf(s, info), branch: info?.gitBranch, status: s.status, statusLabel,
    ago: formatAgo(now - s.lastActionAt, now), lastActionAt: s.lastActionAt, ctxPct: pct, ctxLevel,
    ctxLabel: pct === undefined ? 'unknown' : ctxLevel === 'split' ? `${pct}% · split soon` : `${pct}%`,
    tokensLabel: `${known ? formatTokens(tokens) : '—'} / ${formatTokens(window)}`,
    modelLabel, origin: originOf(info?.entrypoint), pendingTool: s.pendingTool,
    active: s.sessionId === activeId, subs, runningSubs: subs.filter(x => x.status === 'running').length, totalSubs: subs.length,
    subsOpen: !!panel.subagentsOpen[s.sessionId], unread: isUnread(s, panel.seen[s.sessionId] ?? panel.seenBaseline),
  };
}

type Card = (s: SessionState) => CardVM;

/** Status lists across all groups, in display order: cards that need you (incl. ended) and working cards. */
export function statusLists(groups: GroupVM[]): Pick<ViewModel, 'waiting' | 'working'> {
  const cards = groups.flatMap(g => g.cards);
  return { waiting: cards.filter(c => c.status !== 'working'), working: cards.filter(c => c.status === 'working') };
}

function statusGroups(open: SessionState[], card: Card): GroupVM[] {
  const waiting = open.filter(s => s.status !== 'working').map(card).sort((a, b) => b.lastActionAt - a.lastActionAt);
  // Working tiles are ordered by when their current run began (newest first), not by lastActionAt, so they don't
  // reshuffle on every tool call; a resumed or newly started session takes the top slot instead of being buried.
  // Falls back to firstSeenAt until the reducer records `workingSince`.
  const runStart = (s: SessionState) => s.workingSince ?? s.firstSeenAt;
  const working = open.filter(s => s.status === 'working')
    .sort((a, b) => runStart(b) - runStart(a) || a.sessionId.localeCompare(b.sessionId)).map(card);
  return [
    { key: 'waiting', title: 'WAITING ON YOU', cards: waiting, collapsible: false, open: true },
    { key: 'working', title: 'WORKING', cards: working, collapsible: false, open: true },
  ];
}

/**
 * Current: working sessions and those active within the window, in a fixed creation order so a status change never
 * moves a card. Stale: everything else open (idle past the window, or ended), most recently active first.
 */
function recencyGroups(open: SessionState[], card: Card, settings: Settings, panel: PanelStateV1, now: number): GroupVM[] {
  const minutes = Number.isFinite(settings.recencyWindowMinutes) && settings.recencyWindowMinutes >= 1
    ? settings.recencyWindowMinutes : DEFAULT_SETTINGS.recencyWindowMinutes;
  const isCurrent = (s: SessionState) => s.status === 'working' || (s.status !== 'ended' && now - s.lastActionAt <= minutes * 60_000);
  const dir = settings.recencySort === 'createdAsc' ? 1 : -1;
  const current = open.filter(isCurrent)
    .sort((a, b) => dir * (a.firstSeenAt - b.firstSeenAt) || a.sessionId.localeCompare(b.sessionId)).map(card);
  const stale = open.filter(s => !isCurrent(s))
    .sort((a, b) => b.lastActionAt - a.lastActionAt || a.sessionId.localeCompare(b.sessionId)).map(card);
  return [
    { key: 'current', title: 'CURRENT', cards: current, collapsible: false, open: true },
    { key: 'stale', title: 'STALE', cards: stale, collapsible: true, open: !panel.staleSectionClosed },
  ];
}

export function buildViewModel(i: {
  sessions: SessionState[]; info: Map<string, TranscriptInfo>; panel: PanelStateV1;
  settings: Settings; activeId?: string; health: Health; now: number; keys: ViewModel['keys'];
}): ViewModel {
  const visible = i.sessions.filter(s => !s.hidden);
  const isDone = (s: SessionState) => i.panel.done[s.sessionId] !== undefined;
  const card = (s: SessionState) => cardVM(s, i.info.get(s.sessionId), i.panel, i.settings, i.activeId, i.now);
  const open = visible.filter(s => !isDone(s) && (s.status !== 'ended' || i.settings.showEnded));
  const groups = i.settings.grouping === 'status' ? statusGroups(open, card) : recencyGroups(open, card, i.settings, i.panel, i.now);
  const { waiting, working } = statusLists(groups);
  const done = visible.filter(isDone)
    .sort((a, b) => i.panel.done[b.sessionId] - i.panel.done[a.sessionId])
    .map(s => ({
      id: s.sessionId, title: titleOf(s, i.info.get(s.sessionId)), branch: i.info.get(s.sessionId)?.gitBranch,
      started: formatStarted(s.firstSeenAt, i.now),
      startedTitle: `Started ${new Date(s.firstSeenAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}`,
    }));
  return {
    groups, waiting, working, done, doneOpen: i.panel.doneSectionOpen, compact: i.settings.compact, animations: i.settings.animations, sweepMs: i.settings.sweepMs, sparkle: i.settings.sparkle, health: i.health,
    activeId: i.activeId, empty: visible.length === 0, keys: i.keys,
  };
}
