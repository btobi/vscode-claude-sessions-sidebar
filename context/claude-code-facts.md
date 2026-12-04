---
type: Reference
title: Claude Code facts
description: Verified behaviour of Claude Code that the hooks and the store rely on.
tags: [hooks, claude-code]
---
# Verified facts (Claude Code VS Code extension 2.1.318, 2026-11)

Checked with hooks in exec form and an absolute Node path. Claude Code picks up hook changes live through its file watcher (first event about one tool call later).

| Probe | Answer | Evidence |
| --- | --- | --- |
| Subagent events carry `agent_id` | **Yes** for `PostToolUse` (`agentId`, `agentType` on 13 of 15 lines from 3 worktree subagents). `PermissionRequest`/`Notification` not observed; assume the same common fields. | event file |
| `/clear` → new id, `SessionEnd reason=clear` | Inferred yes: every transcript file holds exactly one `sessionId`; the docs list reason `clear`. Not observed. | scan of ~300 transcripts |
| `[1m]` suffix / window | `requestedModel` carries the full id, no suffix by default. | transcript keys |
| `claude-vscode.primaryEditor.open` | `(sessionId?, prompt?)`: reveals an open session panel, shows a session held by the sidebar there, revives remembered tabs, otherwise resumes in a new panel. **Primary path**, with the `/open?session=` URI as fallback. | extension source |
| `CLAUDE_PROJECT_DIR` | **Set** for main and subagent events. Worktree subagents: `cwd = <repo>/.claude/worktrees/agent-…`, `projectDir = <repo>` → membership by `projectDir` is correct. | event file |
| `ppid` | The `claude` native binary of the VS Code extension → liveness probe is valid. | `ps -p <ppid>` |
| `effort` | Present on every event. | event file |

Event files are created with mode `0600`.
