# Security policy

## Report a vulnerability

Do not open a public issue for a security problem.

Use [GitHub private vulnerability reporting](https://github.com/btobi/vscode-claude-sessions-sidebar/security/advisories/new) to send the report. Include the steps to reproduce the problem and the version you use.

You get an answer in 7 days or less.

## Supported versions

Only the latest release gets security fixes.

## What the extension writes on your computer

At start, the extension copies the hook script to `~/.claude/sessions-panel/` and updates a `heartbeat` file there. It adds hook entries to `~/.claude/settings.json` only after you agree, and it makes a backup first (`settings.json.bak-<timestamp>`).

The hook script `~/.claude/sessions-panel/sessions-hook.js` writes one line per hook event to `~/.claude/sessions-panel/events/<session-id>.jsonl`. The files have mode `0600`, the folder has mode `0700`.

Each line holds: event name, session id, timestamp, parent process id, working and project folder, transcript path, session title (Claude Code makes it from the conversation, so it can contain words from your prompts), model, effort, context token count, session start source, end reason, tool name, notification type, subagent id, type and transcript path, and the number of background tasks. The script never writes prompts, tool inputs, responses or file contents.

The extension makes no network calls.

The event files and the Claude Code transcripts are as sensitive as the code and prompts of your sessions. Do not attach them to issues.
