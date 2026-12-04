import { Emitter, type Event } from './util/emitter';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Command the official extension's own `/open` URI handler calls (verified in M0, probe P4). */
export const OPEN_COMMAND = 'claude-vscode.primaryEditor.open';
/** Claude Code chat tabs are webview panels of this view type (VS Code may prefix it). */
const CLAUDE_TAB_VIEW_TYPE = 'claudeVSCodePanel';

export type OpenResult = 'command' | 'uri' | 'uri-failed' | 'invalid' | 'missing';

/** Everything the switcher needs from VS Code and the store, injectable for tests. */
export interface SwitcherDeps {
  transcriptOf(sid: string): string | undefined;
  exists(path: string): boolean;
  hasClaudeExtension(): boolean;
  exec(command: string, ...args: unknown[]): Promise<unknown>;
  openExternal(uri: string): Promise<boolean>;
  uriScheme: string;
  notify(message: string): void;
  /** Called when a click hits a missing transcript; drops the session if it can never be opened again (ended). */
  forget(sid: string): void;
}

/** Opens or focuses a session in the official Claude Code extension and tracks the active session. */
export class Switcher {
  private active: string | undefined;
  private warnedMissing = false;
  private openingId: string | undefined;
  private readonly changed = new Emitter<string | undefined>();
  readonly onDidChangeActive: Event<string | undefined> = this.changed.event;
  private readonly opened = new Emitter<string>();
  /** Fires with the session id after a successful open (command or URI fallback). */
  readonly onDidOpen: Event<string> = this.opened.event;

  constructor(private readonly deps: SwitcherDeps) {}

  get activeId(): string | undefined { return this.active; }
  /** The session a click is currently opening (between the click and the open command settling). */
  get opening(): string | undefined { return this.openingId; }

  setActive(id: string | undefined): void {
    if (id === this.active) return;
    this.active = id;
    this.changed.fire(id);
  }

  async open(sid: string): Promise<OpenResult> {
    if (!UUID.test(sid)) return 'invalid';
    const transcript = this.deps.transcriptOf(sid);
    if (!transcript || !this.deps.exists(transcript)) {
      // An unknown id would silently start a fresh conversation instead.
      this.deps.notify("This session's transcript no longer exists.");
      this.deps.forget(sid);
      return 'invalid';
    }
    if (!this.deps.hasClaudeExtension()) {
      if (!this.warnedMissing) this.deps.notify('Install the Claude Code extension to open sessions from this panel.');
      this.warnedMissing = true;
      return 'missing';
    }
    this.setActive(sid); // highlight immediately; don't wait for the tab change
    this.openingId = sid;
    try {
      return await this.openVia(sid);
    } finally {
      if (this.openingId === sid) this.openingId = undefined;
    }
  }

  private async openVia(sid: string): Promise<OpenResult> {
    try {
      await this.deps.exec(OPEN_COMMAND, sid);
      this.opened.fire(sid);
      return 'command';
    } catch {
      let opened = false;
      try {
        opened = await this.deps.openExternal(`${this.deps.uriScheme}://anthropic.claude-code/open?session=${encodeURIComponent(sid)}`);
      } catch { /* treated as not opened */ }
      // Nothing opened: drop the optimistic highlight so a card that never got focus is not left marked.
      if (!opened && this.active === sid) this.setActive(undefined);
      if (!opened) return 'uri-failed';
      this.opened.fire(sid);
      return 'uri';
    }
  }

  dispose(): void { this.changed.dispose(); this.opened.dispose(); }
}

/** True for the webview tab type of the Claude Code extension. */
export function isClaudeTab(viewType: string): boolean {
  return viewType.endsWith(CLAUDE_TAB_VIEW_TYPE);
}

/** Best-effort hint: the session whose title equals a focused Claude tab's label, only if exactly one matches. */
export function matchTabToSession(label: string, viewType: string, sessions: { id: string; title: string }[]): string | undefined {
  if (!isClaudeTab(viewType)) return undefined;
  const hits = sessions.filter(s => s.title === label);
  return hits.length === 1 ? hits[0].id : undefined;
}

/** The editor tab the panel needs to resolve: an identity key plus what VS Code shows about it. */
export interface TabRef<K> { key: K; label: string; viewType: string }

/**
 * Tracks which editor tab each session lives in, so the highlight follows tabs instead of guessing from titles.
 * A tab is bound to a session when a card click opens it; titles are only a hint for tabs never clicked.
 */
export class TabSessions<K> {
  private readonly byTab = new Map<K, string>();

  /**
   * The session the active tab shows, or undefined when it cannot be told:
   * - no tab / non-Claude tab: undefined (the user left Claude),
   * - Claude tab whose title uniquely matches a session: that session (rebinds the tab; its conversation may have switched),
   * - Claude tab bound by an earlier click: that session,
   * - unbound Claude tab while a click is opening `opening`: that session (the click landed here),
   * - any other Claude tab (new, duplicate or unknown title): undefined, never the previously clicked card.
   */
  resolve(tab: TabRef<K> | undefined, sessions: { id: string; title: string }[], opening: string | undefined): string | undefined {
    if (!tab || !isClaudeTab(tab.viewType)) return undefined;
    const hit = matchTabToSession(tab.label, tab.viewType, sessions);
    if (hit) { this.bind(tab.key, hit); return hit; }
    const bound = this.byTab.get(tab.key);
    if (bound !== undefined) return bound;
    if (opening !== undefined) { this.bind(tab.key, opening); return opening; }
    return undefined;
  }

  /** Records that `sid` is shown in `key` (a session lives in one tab, so older bindings for it are dropped). */
  bind(key: K, sid: string): void {
    for (const [k, v] of this.byTab) if (v === sid && k !== key) this.byTab.delete(k);
    this.byTab.set(key, sid);
  }

  /** Drops bindings for tabs that no longer exist. */
  prune(live: ReadonlySet<K>): void {
    for (const k of this.byTab.keys()) if (!live.has(k)) this.byTab.delete(k);
  }
}
