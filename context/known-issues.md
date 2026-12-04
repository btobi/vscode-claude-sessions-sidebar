---
type: Reference
title: Known issues
description: Minor bugs triaged as OK to defer. Check here before "fixing" one.
tags: [bugs, deferred]
---
# Deferred minor findings

- Hook stdin: `readStdin` busy-spins on EAGAIN; the self-timeout cannot fire during a sync read (the hook `timeout: 5` bounds it).
- Transcript reader: `Buffer.concat` per chunk on multi-MB lines (O(n²) copy); a short read on truncation may join with a gap. Delete+recreate rotation is not detected as a reset.
- Store lock: `fs.stat` after the claim in `acquireLock` is unguarded (can leave a `.stale` dir); the put-back rename has a narrow race; a failed `install.json` write leaves no meta (safe fallback).
- Store: `all()` calls `realpathSync` per call (cache the folders); a lost session that revives keeps `endReason: 'lost'`.
- View model: the model regex turns `claude-sonnet-4-20250514` into `Sonnet 4.20250514` (limit the minor version to `\d{1,2}`); rounding happens before thresholds (69.6 % → warn); `empty` counts hidden sessions; `toLowerCase` length shift in highlight.
- Health: `loggedFailures` is never cleared.
- Subagents: `agentId` from the hook is used in a path without validation (validate `/^[\w-]+$/`).
- Switching: the "transcript no longer exists" message is misleading when `transcriptPath` is not known yet; the `onTabsChanged` hint overrides the last click.
- `scripts/check-keys.mjs` uses a subset fixture and ignores when-clauses; the `statusBarText` `as string` cast is outdated.
