import type { ViewModel } from '../viewModel';

/** Extension → webview. */
export type ToWebview = { type: 'state'; vm: ViewModel } | { type: 'focusFilter' };

type SessionAction = 'open' | 'markDone' | 'restore' | 'toggleSubagents';
type PlainAction = 'toggleDoneSection' | 'toggleStaleSection' | 'install' | 'openDocs' | 'nextWaiting' | 'ready';

/**
 * Webview → extension. `openDocs` opens the fixed hooks docs URL (links do not navigate inside webviews);
 * `nextWaiting` runs the `claudeSessions.nextWaiting` command.
 */
export type FromWebview = { type: SessionAction; sessionId: string } | { type: PlainAction };

const SESSION_ACTIONS: readonly string[] = ['open', 'markDone', 'restore', 'toggleSubagents'] satisfies SessionAction[];
const PLAIN_ACTIONS: readonly string[] = ['toggleDoneSection', 'toggleStaleSection', 'install', 'openDocs', 'nextWaiting', 'ready'] satisfies PlainAction[];

/** Session ids are UUIDs; anything else is rejected before it can become a workspaceState key. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates an untrusted message from the webview; returns a clean copy or undefined. */
export function parseWebviewMessage(m: unknown): FromWebview | undefined {
  if (typeof m !== 'object' || m === null) return undefined;
  const { type, sessionId } = m as { type?: unknown; sessionId?: unknown };
  if (typeof type !== 'string') return undefined;
  if (SESSION_ACTIONS.includes(type)) {
    return typeof sessionId === 'string' && SESSION_ID.test(sessionId) ? { type: type as SessionAction, sessionId } : undefined;
  }
  return PLAIN_ACTIONS.includes(type) ? { type: type as PlainAction } : undefined;
}

export interface WebviewActions {
  open(sessionId: string): unknown; markDone(sessionId: string): unknown; restore(sessionId: string): unknown;
  toggleSubagents(sessionId: string): unknown; toggleDoneSection(): unknown; toggleStaleSection(): unknown; install(): unknown; openDocs(): unknown;
  nextWaiting(): unknown; ready(): unknown;
}

/** Validates and routes one webview message. Resolves false when the message was rejected. */
export async function dispatchWebviewMessage(raw: unknown, a: WebviewActions): Promise<boolean> {
  const m = parseWebviewMessage(raw);
  if (!m) return false;
  if ('sessionId' in m) await a[m.type](m.sessionId);
  else await a[m.type]();
  return true;
}

/** Footer shortcut labels. Must match the keybindings in package.json. */
export function keyHints(platform: NodeJS.Platform | string): ViewModel['keys'] {
  if (platform === 'darwin') return { next: '⌃⌥⌘↓', nextWaiting: '⌃⌥⌘W', markDone: '⌃⌥⌘D' };
  return { next: 'Ctrl+Alt+Shift+N', nextWaiting: 'Ctrl+Alt+Shift+W', markDone: 'Ctrl+Alt+Shift+D' };
}
