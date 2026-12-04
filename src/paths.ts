import * as os from 'node:os';
import * as path from 'node:path';

/** ~/.claude, overridable for tests and fixture runs via CLAUDE_SESSIONS_HOME. */
export const claudeHome = (): string => process.env.CLAUDE_SESSIONS_HOME ?? path.join(os.homedir(), '.claude');
export const panelDir = (): string => path.join(claudeHome(), 'sessions-panel');
export const eventsDir = (): string => path.join(panelDir(), 'events');
export const hookScriptPath = (): string => path.join(panelDir(), 'sessions-hook.js');
export const settingsPath = (): string => path.join(claudeHome(), 'settings.json');
export const disabledFlagPath = (): string => path.join(panelDir(), 'disabled');
export const heartbeatPath = (): string => path.join(panelDir(), 'heartbeat');
