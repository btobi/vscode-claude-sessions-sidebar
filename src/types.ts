export const EVENT_LINE_VERSION = 1 as const;
export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PermissionRequest', 'PermissionDenied',
  'Notification', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PostCompact', 'SessionEnd'] as const;
export type HookEventName = typeof HOOK_EVENTS[number];

/** One line in ~/.claude/sessions-panel/events/<sid>.jsonl */
export interface EventLine {
  v: 1; ts: number; e: HookEventName; sid: string;
  ppid?: number; tp?: string; cwd?: string; projectDir?: string; effort?: string;
  /** present when the event comes from a subagent */
  agentId?: string; agentType?: string;
  /** SessionStart / UserPromptSubmit (title = session_title) */
  source?: string; model?: string; title?: string;
  /** SessionStart resume/fork only */
  contextTokens?: number;
  /** tool_name only, never tool_input */
  tool?: string;
  /** notification_type, SessionEnd reason, agent_transcript_path, Stop background_tasks count (user-started only, see sessions-hook.js) */
  ntype?: string; reason?: string; agentTp?: string; bg?: number;
}

export type SessionStatus = 'approval' | 'yourturn' | 'working' | 'ended';

export interface SubagentState {
  agentId: string; agentType: string; status: 'running' | 'completed' | 'failed';
  startedAt: number; endedAt?: number; transcriptPath?: string;
  /** filled in M3 */
  description?: string; model?: string; tokens?: number;
}

export interface SessionState {
  sessionId: string; transcriptPath?: string; cwd?: string; projectDir?: string; ppid?: number;
  status: SessionStatus; statusBeforeApproval?: Exclude<SessionStatus, 'approval'>;
  pendingTool?: string; pendingAgentId?: string;
  /** hidden = SessionEnd reason clear|resume */
  endReason?: string; hidden: boolean;
  firstSeenAt: number; lastActionAt: number;
  /** Start of the current working run (set when status becomes working from a non-working state); orders working cards. */
  workingSince?: number;
  /** ts of the newest main-session UserPromptSubmit; an interrupt older than this belongs to an earlier turn. */
  promptAt?: number;
  /** ts of the event that started the current "needs you" episode (Stop/idle_prompt from non-yourturn, or entering approval). */
  waitingSince?: number;
  customTitle?: string; model?: string; effort?: string;
  contextTokensHint?: number; contextUnknown: boolean; backgroundTasks: number;
  /** ts of the last PostCompact; context is known again only from a usage line newer than this */
  compactedAt?: number;
  subagents: SubagentState[];
}

/** filled in M3 */
export interface TranscriptInfo {
  contextTokens?: number; model?: string; requestedModel?: string; effort?: string; gitBranch?: string;
  entrypoint?: string; aiTitle?: string; customTitle?: string; version?: string; mtimeMs: number;
  /** epoch ms of the usage line `contextTokens` comes from (its ISO `timestamp`) */
  usageTs?: number;
  /** epoch ms of the newest main-session "[Request interrupted by user…]" line, when found before the scan stopped (it may predate the current turn). Claude Code fires no hook on an interrupt. */
  interruptTs?: number;
}

/** How a card celebrates turning unread (`claudeSessions.unreadSparkle`): plain band, glitter, glitter + ping, or ping + burst. */
export type SparkleStyle = 'off' | 'glitter' | 'ping' | 'levelUp';

export interface Settings {
  compact: boolean; warnAt: number; splitAt: number; contextWindows: Record<string, number>;
  retentionDays: number; showEnded: boolean; animations: boolean;
  /** Duration of the light sweep on a card that just turned unread; 0 = off. */
  sweepMs: number;
  /** Sparkle on the sweep (`claudeSessions.unreadSparkle`). */
  sparkle: SparkleStyle;
  /** 'recency': one Current section ordered by creation plus Stale; 'status': Waiting on you / Working. */
  grouping: 'recency' | 'status';
  /** Recency mode: minutes of inactivity after which a non-working session moves to Stale. */
  recencyWindowMinutes: number;
  recencySort: 'createdDesc' | 'createdAsc';
}

export const DEFAULT_SETTINGS: Settings = { compact: false, warnAt: 70, splitAt: 85, contextWindows: {}, retentionDays: 14, showEnded: true, animations: true, sweepMs: 400, sparkle: 'ping',
  grouping: 'recency', recencyWindowMinutes: 120, recencySort: 'createdDesc' };
