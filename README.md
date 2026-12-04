# Claude Sessions

[![CI](https://github.com/btobi/vscode-claude-sessions-sidebar/actions/workflows/ci.yml/badge.svg)](https://github.com/btobi/vscode-claude-sessions-sidebar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Claude Sessions is a VS Code extension. It shows each Claude Code session of the open workspace as a card in the secondary side bar.

Use it to see these data for each session:

- Does the session wait for you, or does it work?
- How full is the context window?
- How many subagents does the session run?

This extension does not replace the official Claude Code extension. You approve, prompt and stop sessions in the official extension. Click a card to go to that session.

## Requirements

- VS Code 1.106 or later.
- The official Claude Code extension.
- Node.js on your computer. The hooks use Node.js.

## Install

1. Download the `.vsix` file from the [Releases](https://github.com/btobi/vscode-claude-sessions-sidebar/releases) page.
   - Alternative: build the file yourself. Refer to [Build from source](#build-from-source).
2. Install the file:

   ```bash
   code --install-extension claude-sessions-0.1.0.vsix
   ```

   You can also use the Extensions view. Click **…** > **Install from VSIX…**.
3. Restart VS Code.
4. The extension asks: "Claude Sessions needs hooks in ~/.claude/settings.json. Install?" Click **Install**.

The extension does not change `settings.json` before you click **Install**. Before it writes, it makes a backup: `settings.json.bak-<timestamp>`. Your own hooks do not change.

New sessions show immediately. Sessions that already run show after their next step.

## Build from source

1. Clone the repository:

   ```bash
   git clone https://github.com/btobi/vscode-claude-sessions-sidebar.git
   cd vscode-claude-sessions-sidebar
   ```

2. Install the dependencies:

   ```bash
   npm ci
   ```

3. Build and package the extension:

   ```bash
   npm run build && npm run package
   ```

4. Install the file `claude-sessions-0.1.0.vsix`. Refer to [Install](#install), step 2.

## What you see

The panel has these sections:

| Section | Contents |
| --- | --- |
| **Current** | Sessions that work, or that had activity in the last 120 minutes. The order is by creation time, newest first. The order does not change when the status changes. |
| **Stale** | Sessions without activity for more than 120 minutes, and ended sessions. The most recent activity is first. You can collapse this section. |
| **Done** | Sessions that you marked as done with ✓. This section is collapsed at the bottom. Click **Restore** to move a session back. The extension does not mark a session as done automatically. |

The dot on each card shows the status:

| Dot | Status |
| --- | --- |
| Blue | The session needs your approval. |
| Orange | The session waits for your prompt. |
| Green, pulsing | The session works. |

Each card shows these data:

- Status and the time since the last action.
- Title.
- Context bar. The bar is orange at 70 % and more. The bar is red at 85 % and more, with the text "split soon".
- Model and effort.
- Git branch.
- Subagents. Click the row to show one sub-card for each subagent.

Other parts of the panel:

- **Filter field.** Type text to find sessions by title or branch in all sections.
- **Status bar.** The status bar shows a summary, for example `2 waiting · 1 working · 3 subagents`. Click it to open the panel.

To group by status, set `claudeSessions.grouping` to `"status"`. The panel then shows the sections **Waiting on you** and **Working**.

## Commands and keys

| Command | macOS | Windows / Linux |
| --- | --- | --- |
| Claude Sessions: Next Session | ⌃⌥⌘↓ | Ctrl+Alt+Shift+N |
| Claude Sessions: Previous Session | ⌃⌥⌘↑ | Ctrl+Alt+Shift+P |
| Claude Sessions: Next Waiting Session | ⌃⌥⌘W | Ctrl+Alt+Shift+W |
| Claude Sessions: Mark Active Session Done | ⌃⌥⌘D | Ctrl+Alt+Shift+D |
| Claude Sessions: Focus Panel | – | – |
| Claude Sessions: Filter Sessions | – | – |
| Claude Sessions: Install Hooks / Remove Hooks | – | – |
| Claude Sessions: Doctor | – | – |

Keys in the panel:

| Key | Action |
| --- | --- |
| ⌘F / Ctrl+F or `/` | Go to the filter field. |
| Esc | Clear the filter field. |
| ↑ / ↓ | Go to the previous or next card. |

## Settings

| Setting | Default | Function |
| --- | --- | --- |
| `claudeSessions.compact` | `false` | Hides the model row and the branch row. |
| `claudeSessions.warnAt` | `70` | The context bar is orange at this % and more. |
| `claudeSessions.splitAt` | `85` | The context bar is red and shows "split soon" at this % and more. |
| `claudeSessions.contextWindows` | `{}` | Sets the window size for a model id. Defaults: 1M for 5.x models, `[1m]` variants and sessions above 200k tokens. 200k for all other models. |
| `claudeSessions.retentionDays` | `14` | Deletes event files that are older than this number of days. |
| `claudeSessions.showEnded` | `true` | Keeps ended sessions in the list until you mark them as done. |
| `claudeSessions.grouping` | `"recency"` | `"recency"`: sections Current and Stale. `"status"`: sections Waiting on you and Working. |
| `claudeSessions.recencyWindowMinutes` | `120` | Recency grouping only. Minutes without activity before a session moves to Stale. |
| `claudeSessions.recencySort` | `"createdDesc"` | Recency grouping only. `createdDesc`: newest first. `createdAsc`: oldest first. |
| `claudeSessions.animations` | `true` | Animates cards when they show, move between sections or go to Done. |
| `claudeSessions.sweepDurationMs` | `400` | Duration in ms (0–3000) of the light sweep on a card that becomes unread. `0` stops the sweep. Plays only when animations are on. |
| `claudeSessions.unreadSparkle` | `"ping"` | Effect on the sweep: `off`, `glitter`, `ping` or `levelUp`. Plays only when the sweep plays. |

## Privacy

The script `~/.claude/sessions-panel/sessions-hook.js` runs on 12 Claude Code hook events. For each event, the script adds one line to `~/.claude/sessions-panel/events/<session-id>.jsonl`. The files have mode `0600`. The folder has mode `0700`.

Each line contains these data:

- Event name, session id and timestamp.
- Process id of the parent Claude Code process.
- Working folder, project folder and transcript path.
- Session title. Claude Code makes this title from the conversation, so it can contain words from your prompts.
- Model, effort and the number of context tokens.
- Session start source and end reason.
- Tool **name** and notification type.
- Subagent id, subagent type and subagent transcript path.
- Number of background tasks.

The script does not write prompts, tool inputs, responses or file contents. The extension reads more context and subagent data from the Claude Code transcripts when it needs them. It does not copy these data.

The extension makes no network calls.

> **Caution:** The event files and the transcripts are as sensitive as the code and prompts of your sessions. Do not attach them to tickets, issues or chats.

The extension deletes event files after 14 days (`claudeSessions.retentionDays`).

For more data, refer to [SECURITY.md](SECURITY.md).

## Troubleshooting

### Find the cause of a problem

1. Open the Command Palette.
2. Run **Claude Sessions: Doctor**.

The Doctor only reads. It does not change your settings. It examines these items:

- The Node.js path that the hooks use.
- The version of the hook script.
- The 12 hook entries.
- The organization policy flags `disableAllHooks` and `allowManagedHooksOnly`.
- The events folder.
- The age of the last event.
- The `disabled` file.

### The status bar shows "hooks silent"

Claude Code writes transcripts in this workspace, but no hook events arrive. Usually, the Node.js path changed, for example after an `nvm` switch.

To repair the hooks, run **Claude Sessions: Install Hooks** again.

### Stop the hooks for a period

To stop the hooks but keep them in `settings.json`, create this file: `~/.claude/sessions-panel/disabled`.

To start the hooks again, delete the file.

## Uninstall

1. Run **Claude Sessions: Remove Hooks**. This command removes only the entries that the extension added. Your other settings do not change.
2. Uninstall the extension in the Extensions view.
3. Restart VS Code.

If you do not do step 1, the extension removes the hooks after the restart. If it cannot remove them, it creates the `disabled` file. If this uninstall step does not run, the script stops 7 days after the last activity of the extension.

## Known limitations

- You approve a tool that runs for a long time. The card shows "Needs approval" until the tool stops. Claude Code sends no event during that time.
- An approved tool fails. The card shows "Needs approval" until the next step of Claude. The extension does not use the `PostToolUseFailure` event.
- Two approval prompts are open at the same time, for example from two subagents. The card shows them as one. The card changes when you answer one of them.
- Sessions from the terminal CLI or from the desktop app in the same folder also show. They have the tag `CLI` or `Desktop`. Click such a card to continue the session in VS Code.
- A click opens a session with the open command of the official extension. If that command fails, the extension uses the documented `/open?session=` link. If Claude Code changes this behavior, a click can start a new chat.

## Development

```bash
npm ci
npm test          # unit tests (vitest)
npm run test:int  # integration tests in a downloaded VS Code
npm run bench     # transcript reader on a 50 MB file
npm run build && code --extensionDevelopmentPath=$PWD
```

To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Tobias Bodor
