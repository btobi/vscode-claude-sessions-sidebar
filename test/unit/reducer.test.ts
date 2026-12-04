import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { applyEvent, foldEvents } from '../../src/store/reducer';
import type { EventLine, HookEventName } from '../../src/types';

const ev = (e: HookEventName, ts: number, extra: Partial<EventLine> = {}): EventLine => ({ v: 1, ts, e, sid: 's1', ...extra });
const fold = (events: EventLine[]) => foldEvents(events).get('s1');

describe('reducer', () => {
  it('promptAt: newest main-session UserPromptSubmit only', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('PostToolUse', 3), ev('UserPromptSubmit', 4, { agentId: 'a' })])!.promptAt).toBe(2);
  });
  it('waitingSince: set by Stop after a prompt', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Stop', 5)])!.waitingSince).toBe(5);
  });
  it('waitingSince: idle_prompt from working sets it', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Notification', 70, { ntype: 'idle_prompt' })])!.waitingSince).toBe(70);
  });
  it('waitingSince: idle_prompt while in approval does not refresh', () => {
    const s = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('PermissionRequest', 3, { tool: 'Bash' }), ev('Notification', 70, { ntype: 'idle_prompt' })])!;
    expect(s.waitingSince).toBe(3);
    expect(s.status).toBe('yourturn');
  });
  it('waitingSince: not set by SessionStart or a new session', () => {
    expect(fold([ev('SessionStart', 1)])!.waitingSince).toBeUndefined();
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Stop', 5), ev('SessionStart', 9, { source: 'resume' })])!.waitingSince).toBeUndefined();
  });
  it('waitingSince: compact SessionStart keeps it', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Stop', 5), ev('SessionStart', 9, { source: 'compact' })])!.waitingSince).toBe(5);
  });
  it('waitingSince: idle_prompt while yourturn does not refresh', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Stop', 5), ev('Notification', 70, { ntype: 'idle_prompt' })])!.waitingSince).toBe(5);
  });
  it('waitingSince: set when entering approval, kept on leaving it', () => {
    const base = [ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('PermissionRequest', 3, { tool: 'Bash' })];
    expect(fold(base)!.waitingSince).toBe(3);
    const s = fold([...base, ev('PostToolUse', 4)])!;
    expect(s.status).toBe('working');
    expect(s.waitingSince).toBe(3);
    expect(fold([...base, ev('PostToolUse', 4), ev('Stop', 6)])!.waitingSince).toBe(6);
  });
  it('start → yourturn', () => {
    expect(fold([ev('SessionStart', 1)])!.status).toBe('yourturn');
  });
  it('prompt → working', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2)])!.status).toBe('working');
  });
  it('stop → yourturn', () => {
    expect(fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Stop', 3)])!.status).toBe('yourturn');
  });
  it('sorts by ts before folding', () => {
    const s = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Stop', 4), ev('PostToolUse', 3)]);
    expect(s!.status).toBe('yourturn');
  });
  it('permission then post-tool returns to working', () => {
    const s = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('PermissionRequest', 3, { tool: 'Bash' })]);
    expect(s!.status).toBe('approval');
    expect(s!.pendingTool).toBe('Bash');
    const s2 = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('PermissionRequest', 3, { tool: 'Bash' }), ev('PostToolUse', 4)]);
    expect(s2!.status).toBe('working');
    expect(s2!.pendingTool).toBeUndefined();
    expect(s2!.statusBeforeApproval).toBeUndefined();
  });
  it('permission then denied returns to previous', () => {
    const s = fold([ev('SessionStart', 1), ev('PermissionRequest', 2, { tool: 'Bash' }), ev('PermissionDenied', 3)]);
    expect(s!.status).toBe('yourturn');
    expect(s!.pendingTool).toBeUndefined();
  });
  it('background subagent tool use after Stop keeps yourturn', () => {
    const s = fold([ev('SessionStart', 1), ev('Stop', 5), ev('PostToolUse', 6, { agentId: 'a' })]);
    expect(s!.status).toBe('yourturn');
  });
  it('subagent permission after Stop shows approval and reverts', () => {
    const base = [ev('SessionStart', 1), ev('Stop', 5), ev('PermissionRequest', 6, { agentId: 'a', tool: 'Bash' })];
    const s = fold(base)!;
    expect(s.status).toBe('approval');
    expect(s.pendingTool).toBe('Bash');
    expect(fold([...base, ev('PostToolUse', 7, { agentId: 'a' })])!.status).toBe('yourturn');
  });
  it('main PostToolUse keeps subagent approval visible until the subagent proceeds', () => {
    const base = [ev('SessionStart', 1), ev('Stop', 5), ev('PermissionRequest', 6, { agentId: 'a', tool: 'Bash' }), ev('PostToolUse', 7)];
    const s = fold(base)!;
    expect(s.status).toBe('approval');
    expect(s.pendingTool).toBe('Bash');
    expect(fold([...base, ev('PostToolUse', 8, { agentId: 'a' })])!.status).toBe('yourturn');
  });
  it('cwd only from main events; projectDir/ppid/effort from any', () => {
    const s = fold([ev('SessionStart', 1, { cwd: '/main' }), ev('PostToolUse', 2, { agentId: 'a', cwd: '/wt', projectDir: '/p', ppid: 7, effort: 'low' })])!;
    expect(s).toMatchObject({ cwd: '/main', projectDir: '/p', ppid: 7, effort: 'low' });
  });
  it('permission_prompt notification enters approval once', () => {
    const s = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('Notification', 3, { ntype: 'permission_prompt' }), ev('Notification', 4, { ntype: 'agent_needs_input' })])!;
    expect(s.status).toBe('approval');
    expect(s.statusBeforeApproval).toBe('working');
  });
  it('idle_prompt from main → yourturn; from subagent is ignored', () => {
    const w = [ev('SessionStart', 1), ev('UserPromptSubmit', 2)];
    expect(fold([...w, ev('Notification', 3, { ntype: 'idle_prompt' })])!.status).toBe('yourturn');
    expect(fold([...w, ev('Notification', 3, { ntype: 'idle_prompt', agentId: 'a' })])!.status).toBe('working');
    expect(fold([...w, ev('Notification', 3, { ntype: 'other' })])!.status).toBe('working');
  });
  it('SessionEnd clear hides', () => {
    const s = fold([ev('SessionStart', 1), ev('SessionEnd', 2, { reason: 'clear' })])!;
    expect(s.hidden).toBe(true);
    expect(s.status).toBe('ended');
  });
  it('SessionEnd prompt_input_exit shows ended', () => {
    const s = fold([ev('SessionStart', 1), ev('SessionEnd', 2, { reason: 'prompt_input_exit' })])!;
    expect(s.hidden).toBe(false);
    expect(s.status).toBe('ended');
    expect(s.endReason).toBe('prompt_input_exit');
  });
  it('SessionStart after hidden unhides', () => {
    const s = fold([ev('SessionStart', 1), ev('SessionEnd', 2, { reason: 'resume' }), ev('SessionStart', 3)])!;
    expect(s.hidden).toBe(false);
    expect(s.status).toBe('yourturn');
    expect(s.endReason).toBeUndefined();
  });
  it('SessionEnd completes running subagents', () => {
    const s = fold([ev('SessionStart', 1), ev('SubagentStart', 2, { agentId: 'a', agentType: 'x' }), ev('SessionEnd', 3, { reason: 'logout' })])!;
    expect(s.subagents[0]).toMatchObject({ status: 'completed', endedAt: 3 });
  });
  it('subagent total counts unique ids', () => {
    const s = fold([ev('SessionStart', 1),
      ev('SubagentStart', 2, { agentId: 'a', agentType: 'x' }), ev('SubagentStop', 3, { agentId: 'a', agentTp: '/t' }),
      ev('SubagentStart', 4, { agentId: 'a', agentType: 'x' }), ev('SubagentStart', 5, { agentId: 'b', agentType: 'y' })])!;
    expect(s.subagents.length).toBe(2);
    const a = s.subagents.find(x => x.agentId === 'a')!;
    expect(a.startedAt).toBe(2);
    expect(a.status).toBe('running');
    expect(a.endedAt).toBeUndefined();
  });
  it('SubagentStop records end and transcript path', () => {
    const s = fold([ev('SessionStart', 1), ev('SubagentStart', 2, { agentId: 'a', agentType: 'x' }), ev('SubagentStop', 3, { agentId: 'a', agentTp: '/t' })])!;
    expect(s.subagents[0]).toMatchObject({ status: 'completed', endedAt: 3, transcriptPath: '/t' });
  });
  it('PostCompact marks context unknown', () => {
    const s = fold([ev('SessionStart', 1, { contextTokens: 100 }), ev('PostCompact', 2)])!;
    expect(s.contextUnknown).toBe(true);
    expect(s.contextTokensHint).toBeUndefined();
    expect(s.compactedAt).toBe(2);
  });
  it('mid-turn compaction, PostCompact then SessionStart(compact): stays working, context unknown', () => {
    const s = fold([ev('SessionStart', 1, { source: 'startup' }), ev('UserPromptSubmit', 2),
      ev('PostCompact', 3), ev('SessionStart', 4, { source: 'compact', model: 'm2' })])!;
    expect(s.status).toBe('working');
    expect(s.contextUnknown).toBe(true);
    expect(s.compactedAt).toBe(3);
    expect(s.model).toBe('m2');
  });
  it('mid-turn compaction, SessionStart(compact) then PostCompact: stays working, context unknown', () => {
    const s = fold([ev('SessionStart', 1, { source: 'startup' }), ev('UserPromptSubmit', 2),
      ev('SessionStart', 3, { source: 'compact', title: 'Renamed' }), ev('PostCompact', 4)])!;
    expect(s.status).toBe('working');
    expect(s.contextUnknown).toBe(true);
    expect(s.compactedAt).toBe(4);
    expect(s.customTitle).toBe('Renamed');
  });
  it('SessionStart(compact) does not un-hide or un-end a session', () => {
    const s = fold([ev('SessionStart', 1), ev('SessionEnd', 2, { reason: 'clear' }), ev('SessionStart', 3, { source: 'compact' })])!;
    expect(s).toMatchObject({ status: 'ended', hidden: true, endReason: 'clear' });
  });
  it('a non-compact SessionStart resets the compaction state', () => {
    const s = fold([ev('SessionStart', 1), ev('PostCompact', 2), ev('SessionStart', 3, { source: 'resume', contextTokens: 50 })])!;
    expect(s).toMatchObject({ status: 'yourturn', contextUnknown: false, compactedAt: undefined, contextTokensHint: 50 });
  });
  it('SubagentStop of the subagent awaiting approval leaves approval', () => {
    const s = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('SubagentStart', 3, { agentId: 'a', agentType: 'x' }),
      ev('PermissionRequest', 4, { agentId: 'a', tool: 'Bash' }), ev('SubagentStop', 5, { agentId: 'a' })])!;
    expect(s.status).toBe('working');
    expect(s.pendingTool).toBeUndefined();
    expect(s.pendingAgentId).toBeUndefined();
  });
  it('SubagentStop of another subagent keeps approval', () => {
    const s = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 2), ev('SubagentStart', 3, { agentId: 'a', agentType: 'x' }),
      ev('SubagentStart', 3, { agentId: 'b', agentType: 'x' }),
      ev('PermissionRequest', 4, { agentId: 'a', tool: 'Bash' }), ev('SubagentStop', 5, { agentId: 'b' })])!;
    expect(s.status).toBe('approval');
    expect(s.pendingAgentId).toBe('a');
  });
  it('Stop stores background count', () => {
    expect(fold([ev('SessionStart', 1), ev('Stop', 2, { bg: 2 })])!.backgroundTasks).toBe(2);
    expect(fold([ev('SessionStart', 1), ev('Stop', 2, { bg: 2 }), ev('Stop', 3)])!.backgroundTasks).toBe(0);
  });
  it('copies metadata and tracks lastActionAt', () => {
    const s = fold([ev('SessionStart', 5, { tp: '/t', cwd: '/c', projectDir: '/p', ppid: 9, effort: 'high', model: 'm', title: 'T' }),
      ev('PostToolUse', 3, { agentId: 'a', tp: '/sub' })])!;
    expect(s).toMatchObject({ transcriptPath: '/t', cwd: '/c', projectDir: '/p', ppid: 9, effort: 'high', model: 'm', customTitle: 'T', firstSeenAt: 3, lastActionAt: 5 });
  });
  it('ignores unknown version', () => {
    const bad = { ...ev('SessionStart', 1), v: 2 } as unknown as EventLine;
    expect(foldEvents([bad]).size).toBe(0);
  });
  it('applyEvent does not mutate its input', () => {
    const s0 = applyEvent(undefined, ev('SessionStart', 1));
    const snap = JSON.stringify(s0);
    applyEvent(s0, ev('SubagentStart', 2, { agentId: 'a', agentType: 'x' }));
    applyEvent(s0, ev('Stop', 3));
    expect(JSON.stringify(s0)).toBe(snap);
  });

  const dir = path.join(__dirname, '../fixtures/events');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')) : [];
  it.skipIf(files.length === 0)('fixtures fold without throwing', () => {
    for (const f of files) {
      const events = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as EventLine);
      for (const s of foldEvents(events).values()) expect(['approval', 'yourturn', 'working', 'ended']).toContain(s.status);
    }
  });
});

describe('workingSince', () => {
  it('is set when a run starts and kept while it keeps working', () => {
    const a = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 10), ev('PostToolUse', 20)])!;
    expect(a.workingSince).toBe(10);
    const b = fold([ev('SessionStart', 1), ev('UserPromptSubmit', 10), ev('Stop', 30), ev('UserPromptSubmit', 99)])!;
    expect(b.workingSince).toBe(99);
  });
});
