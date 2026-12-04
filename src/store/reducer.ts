import type { EventLine, SessionState, SubagentState } from '../types';

/** Clear pendingTool, pendingAgentId and statusBeforeApproval. Mutates (callers pass a copy). */
export function clearPending(s: SessionState): void {
  s.pendingTool = undefined;
  s.pendingAgentId = undefined;
  s.statusBeforeApproval = undefined;
}

/** Mark every running subagent as completed. Mutates (callers pass a copy). */
export function completeRunningSubagents(s: SessionState, endedAt: number): void {
  s.subagents = s.subagents.map(a => (a.status === 'running' ? { ...a, status: 'completed' as const, endedAt } : a));
}

function enterApproval(s: SessionState, tool: string | undefined, agentId: string | undefined, ts: number): void {
  if (s.status === 'approval') return;
  s.waitingSince = ts;
  s.statusBeforeApproval = s.status === 'ended' ? 'working' : s.status;
  s.status = 'approval';
  s.pendingTool = tool;
  s.pendingAgentId = agentId;
}

/** Start of the current working run; kept while working/approval so card order stays stable. */
function startRun(s: SessionState, ts: number): void {
  if (s.status !== 'working' && s.status !== 'approval') s.workingSince = ts;
}

function leaveApproval(s: SessionState): void {
  s.status = s.statusBeforeApproval ?? 'working';
  clearPending(s);
}

function upsertSubagent(s: SessionState, agentId: string, update: (prev: SubagentState | undefined) => SubagentState): void {
  const i = s.subagents.findIndex(a => a.agentId === agentId);
  const next = update(i >= 0 ? s.subagents[i] : undefined);
  s.subagents = i >= 0 ? s.subagents.map((a, j) => (j === i ? next : a)) : [...s.subagents, next];
}

export function applyEvent(prev: SessionState | undefined, ev: EventLine): SessionState {
  const s: SessionState = prev
    ? { ...prev, subagents: [...prev.subagents] }
    : { sessionId: ev.sid, status: 'yourturn', hidden: false, contextUnknown: false, backgroundTasks: 0, subagents: [], firstSeenAt: ev.ts, lastActionAt: ev.ts };
  const main = ev.agentId === undefined;

  s.firstSeenAt = Math.min(s.firstSeenAt, ev.ts);
  s.lastActionAt = Math.max(s.lastActionAt, ev.ts);
  if (main && ev.tp !== undefined) s.transcriptPath = ev.tp;
  if (main && ev.cwd !== undefined) s.cwd = ev.cwd;
  if (ev.projectDir !== undefined) s.projectDir = ev.projectDir;
  if (ev.ppid !== undefined) s.ppid = ev.ppid;
  if (ev.effort !== undefined) s.effort = ev.effort;

  switch (ev.e) {
    case 'SessionStart':
      if (ev.model !== undefined) s.model = ev.model;
      if (ev.title) s.customTitle = ev.title;
      // Compaction fires SessionStart(source=compact), possibly mid-turn: keep status and the unknown context.
      if (ev.source === 'compact') break;
      s.status = 'yourturn';
      s.waitingSince = undefined;
      s.hidden = false;
      s.endReason = undefined;
      if (ev.contextTokens !== undefined) s.contextTokensHint = ev.contextTokens;
      s.contextUnknown = false;
      s.compactedAt = undefined;
      break;
    case 'UserPromptSubmit':
      if (!main) break;
      startRun(s, ev.ts);
      s.status = 'working';
      s.promptAt = ev.ts;
      clearPending(s);
      if (ev.title) s.customTitle = ev.title;
      break;
    case 'PostToolUse':
      if (main) {
        if (s.pendingAgentId === undefined) {
          if (s.status !== 'ended') {
            startRun(s, ev.ts);
            s.status = 'working';
          }
          clearPending(s);
        } else if (s.status !== 'ended' && s.status !== 'approval') {
          startRun(s, ev.ts);
          s.status = 'working';
        }
      } else if (s.pendingAgentId === ev.agentId) {
        leaveApproval(s);
      }
      break;
    case 'PermissionRequest':
      enterApproval(s, ev.tool, ev.agentId, ev.ts);
      break;
    case 'PermissionDenied':
      if (s.status === 'approval') leaveApproval(s);
      break;
    case 'Notification':
      if (ev.ntype === 'permission_prompt' || ev.ntype === 'agent_needs_input') {
        enterApproval(s, undefined, ev.agentId, ev.ts);
      } else if (ev.ntype === 'idle_prompt' && main) {
        if (s.status !== 'yourturn' && s.status !== 'approval') s.waitingSince = ev.ts;
        s.status = 'yourturn';
        clearPending(s);
      }
      break;
    case 'Stop':
    case 'StopFailure':
      if (!main) break;
      if (s.status !== 'yourturn') s.waitingSince = ev.ts;
      s.status = 'yourturn';
      clearPending(s);
      s.backgroundTasks = ev.bg ?? 0;
      break;
    case 'SubagentStart':
      if (ev.agentId === undefined) break;
      upsertSubagent(s, ev.agentId, p => ({
        ...p, agentId: ev.agentId!, agentType: ev.agentType ?? p?.agentType ?? 'unknown',
        status: 'running', startedAt: p?.startedAt ?? ev.ts, endedAt: undefined,
      }));
      break;
    case 'SubagentStop':
      if (ev.agentId === undefined) break;
      upsertSubagent(s, ev.agentId, p => ({
        ...p, agentId: ev.agentId!, agentType: p?.agentType ?? ev.agentType ?? 'unknown',
        status: 'completed', startedAt: p?.startedAt ?? ev.ts, endedAt: ev.ts, transcriptPath: ev.agentTp,
      }));
      if (s.status === 'approval' && s.pendingAgentId === ev.agentId) leaveApproval(s);
      break;
    case 'PostCompact':
      s.contextUnknown = true;
      s.contextTokensHint = undefined;
      s.compactedAt = ev.ts;
      break;
    case 'SessionEnd':
      s.status = 'ended';
      s.endReason = ev.reason;
      s.hidden = ev.reason === 'clear' || ev.reason === 'resume';
      clearPending(s);
      completeRunningSubagents(s, ev.ts);
      break;
  }
  return s;
}

export function foldEvents(events: EventLine[]): Map<string, SessionState> {
  const sorted = events.filter(e => e.v === 1).map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.ts - b.e.ts || a.i - b.i);
  const out = new Map<string, SessionState>();
  for (const { e } of sorted) out.set(e.sid, applyEvent(out.get(e.sid), e));
  return out;
}
