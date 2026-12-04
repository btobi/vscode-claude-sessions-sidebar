---
type: Reference
title: Invariants
description: Non-obvious rules, data flow and contracts an agent must not break; points to code instead of copying it.
tags: [architecture, invariants]
---
# Data flow
Hook (`src/hook/sessions-hook.js`) → `events/<sid>.jsonl` → `store/eventWatcher.ts` (fs.watch + poll) → `store/reducer.ts` (pure fold, sorted by `ts`) → `store/sessionStore.ts` (workspace filter, ppid liveness) → `store/enricher.ts` (transcript tails, subagent `meta.json`) → `viewModel.ts` (pure) → `webview/` + `statusBar.ts`. Actions go back through the official extension (`switcher.ts`). Wiring and timers: `extension.ts`.

Logic lives in vscode-free modules (reducer, viewModel, webview/view, webview/motion, statusBarText, filter, stableOrder) so it is unit-testable in Node; keep vscode-bound files thin.

# Hook contract
- Plain CommonJS Node; never prints, never throws, always exits 0. Stores tool **names** only, never prompts or inputs.
- `EventLine` in `src/types.ts` mirrors `toEventLine` in the hook script: change both together.
- Any change to the hook script bumps `SCRIPT_VERSION`; `ensureScriptCurrent` and Doctor rely on it.
- Pause flag: `~/.claude/sessions-panel/disabled`. The script stops on its own after 7 days without an extension heartbeat.

# State rules
- Main-session PostToolUse while `pendingAgentId` is set keeps `approval` (a subagent prompt must stay visible).
- After PostCompact, context is unknown until a usage line newer than `compactedAt`.
- SessionEnd reason `clear`/`resume` sets `hidden`.
- Claude Code fires no hook on a user interrupt (Esc). `applyInterrupt` (`store/enricher.ts`, applied in `rebuild`) turns working/approval into yourturn when the transcript's newest interrupt marker is newer than `promptAt` (strict) and at most `INTERRUPT_GRACE_MS` older than `lastActionAt`; the reducer's raw status stays working, so the session keeps being polled (every 3 s, mtime-gated).
- Context window: 1M for 5.x models and `[1m]` variants (or when tokens exceed 200k), else 200k.
- `Health` is `ok | noHooks | blocked | silent`; hook status `outdated` maps to `noHooks`.

# View model
`groups` is what the panel renders (recency: current/stale; status: waiting/working). `waiting`/`working` are status lists across all groups, used by the status bar and `nextWaiting`; don't render from them.

# Webview
Strict CSP in `webview/provider.ts`. Every incoming message goes through `parseWebviewMessage` (`webview/protocol.ts`), which validates the type and session ids (UUID). New messages must be added there.

# Build and tests
- `esbuild.mjs` builds `dist/extension.js`, `dist/webview.js` and `dist/uninstall.js` (plain Node, no `vscode` import) and copies the hook script and CSS into `dist/`.
- `npm run test:int` runs in a downloaded VS Code with an isolated `CLAUDE_SESSIONS_HOME`; needed for wiring/UI changes, not pure-module changes.

# Known, deferred
Minor bugs triaged as OK to defer are listed in `context/known-issues.md` (e.g. the model-name regex, `realpathSync` per call). Check there before "fixing" one.

# Privacy
Event logs and transcripts are as sensitive as the code and prompts of the sessions. Never attach them to tickets, issues or chats.
