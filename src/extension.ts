import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { currentHealth, healthTick, installLockFree, onDidChangeHealth, readSettings, recordedNodePath, refreshHealth, type Health } from './health';
import { renderDoctorMarkdown, runDoctor } from './doctor';
import { silenceInputs } from './silence';
import { install, uninstall, ensureScriptCurrent, type InstallResult } from './hook/installer';
import { resolveNodePath } from './hook/nodePath';
import { disposeLog, log } from './log';
import { eventsDir, heartbeatPath, panelDir } from './paths';
import { EventWatcher } from './store/eventWatcher';
import { SessionStore } from './store/sessionStore';
import { DEFAULT_SETTINGS, type Settings } from './types';
import { PanelState } from './panelState';
import { existsSync } from 'node:fs';
import { buildViewModel, type ViewModel } from './viewModel';
import { Switcher, TabSessions, isClaudeTab, matchTabToSession, type TabRef } from './switcher';
import { autoSeenId } from './seen';
import { applyInterrupt, Enricher, mergeSubagentDetails, needsPeriodicEnrich, sessionsToEnrich } from './store/enricher';
import { keyHints } from './webview/protocol';
import { sparkleStyle, sweepDuration } from './webview/motion';
import { SessionsViewProvider } from './webview/provider';
import { registerCommands } from './commands';
import { SessionsStatusBar } from './statusBar';

const HOOKS_DOCS = 'https://code.claude.com/docs/en/hooks';
const AGO_REFRESH_MS = 30_000;
/** Running sessions are polled this often: an interrupt (Esc) shows up only in the transcript. Cheap: mtime check first. */
const RUNNING_POLL_MS = 3_000;
const HOUR_MS = 3_600_000;
const LIVENESS_MS = 30_000;
const SILENCE_CHECK_MS = 60_000;

export interface ClaudeSessionsApi {
  store: SessionStore;
  currentHealth: () => Health;
  onDidChangeHealth: typeof onDidChangeHealth;
}

let store: SessionStore | undefined;

/** The running store, for later tasks (webview panel) to subscribe to. */
export function getSessionStore(): SessionStore | undefined { return store; }

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function retentionDays(): number {
  const v = vscode.workspace.getConfiguration('claudeSessions').get<number>('retentionDays', DEFAULT_SETTINGS.retentionDays);
  return typeof v === 'number' && v > 0 ? v : DEFAULT_SETTINGS.retentionDays;
}

async function touchHeartbeat(): Promise<void> {
  try {
    await fs.mkdir(panelDir(), { recursive: true, mode: 0o700 });
    await fs.writeFile(heartbeatPath(), `${Date.now()}\n`, { mode: 0o600 });
  } catch (e) {
    log(`heartbeat failed: ${errText(e)}`);
  }
}

function describeFailure(r: Extract<InstallResult, { ok: false }>): string {
  switch (r.reason) {
    case 'locked': return 'another install or removal is in progress. Try again in a moment.';
    case 'notStrictJson': return `~/.claude/settings.json is not strict JSON (${r.detail ?? 'parse error'}). Fix it and try again.`;
    default: return r.detail ?? 'I/O error';
  }
}

async function installHooks(extensionScript: string): Promise<void> {
  const nodePath = resolveNodePath(recordedNodePath(readSettings()));
  if (!nodePath) {
    void vscode.window.showErrorMessage('Claude Sessions: could not find a Node.js binary ("node" on PATH). Hooks were not installed.');
    log('install skipped: node not found');
    return;
  }
  const r = await install({ nodePath, extensionScript });
  if (r.ok) {
    log(`hooks installed (node ${nodePath})${r.backup ? `, backup ${r.backup}` : ''}`);
    void vscode.window.showInformationMessage(`Claude Sessions: hooks installed.${r.backup ? ` Backup: ${r.backup}` : ''}`);
  } else {
    log(`install failed: ${r.reason} ${r.detail ?? ''}`);
    void vscode.window.showErrorMessage(`Claude Sessions: hooks not installed – ${describeFailure(r)}`);
  }
  refreshHealth();
}

async function removeHooks(): Promise<void> {
  const r = await uninstall();
  if (r.ok) {
    log(`hooks removed${r.backup ? `, backup ${r.backup}` : ''}`);
    void vscode.window.showInformationMessage(`Claude Sessions: hooks removed.${r.backup ? ` Backup: ${r.backup}` : ''}`);
  } else {
    log(`remove failed: ${r.reason} ${r.detail ?? ''}`);
    void vscode.window.showErrorMessage(`Claude Sessions: hooks not removed – ${describeFailure(r)}`);
  }
  refreshHealth();
}

function promptForHooks(extensionScript: string): void {
  const { status, health } = refreshHealth();
  log(`hook status: ${status}`);
  if (health === 'noHooks' && status !== 'unreadable' && installLockFree()) {
    void vscode.window.showInformationMessage('Claude Sessions needs hooks in ~/.claude/settings.json. Install?', 'Install', 'Not now')
      .then(choice => { if (choice === 'Install') return installHooks(extensionScript); });
  } else if (health === 'blocked') {
    void vscode.window.showWarningMessage('Claude Sessions: hooks are disabled in your Claude Code settings (disableAllHooks / allowManagedHooksOnly), so sessions cannot be tracked.', 'Learn more')
      .then(choice => { if (choice === 'Learn more') return vscode.env.openExternal(vscode.Uri.parse(HOOKS_DOCS)); });
  } else if (status === 'unreadable') {
    void vscode.window.showWarningMessage('Claude Sessions: ~/.claude/settings.json could not be read as strict JSON, so the hook status is unknown.');
  }
}

function readPanelSettings(): Settings {
  const c = vscode.workspace.getConfiguration('claudeSessions');
  const d = DEFAULT_SETTINGS;
  return {
    compact: c.get<boolean>('compact', d.compact),
    warnAt: c.get<number>('warnAt', d.warnAt),
    splitAt: c.get<number>('splitAt', d.splitAt),
    contextWindows: c.get<Record<string, number>>('contextWindows', d.contextWindows),
    retentionDays: retentionDays(),
    showEnded: c.get<boolean>('showEnded', d.showEnded),
    animations: c.get<boolean>('animations', d.animations),
    sweepMs: sweepDuration(c.get<number>('sweepDurationMs', d.sweepMs)),
    sparkle: sparkleStyle(c.get<unknown>('unreadSparkle', d.sparkle)),
    grouping: c.get<string>('grouping', d.grouping) === 'status' ? 'status' : 'recency',
    recencyWindowMinutes: c.get<number>('recencyWindowMinutes', d.recencyWindowMinutes),
    recencySort: c.get<string>('recencySort', d.recencySort) === 'createdAsc' ? 'createdAsc' : 'createdDesc',
  };
}

/** What commands and the status bar (T16) need from the panel wiring. */
export interface PanelHandle {
  provider: SessionsViewProvider;
  switcher: Switcher;
  panel: PanelState;
  /** The view model last sent to the webview. */
  latest(): ViewModel | undefined;
  rebuild(): void;
  /** Fires after every rebuild with the fresh view model. */
  onDidUpdate(listener: (vm: ViewModel) => void): vscode.Disposable;
}

function createSwitcher(s: SessionStore): Switcher {
  return new Switcher({
    transcriptOf: sid => s.get(sid)?.transcriptPath,
    exists: p => existsSync(p),
    hasClaudeExtension: () => vscode.extensions.getExtension('anthropic.claude-code') !== undefined,
    exec: (command, ...args) => Promise.resolve(vscode.commands.executeCommand(command, ...args)),
    openExternal: uri => Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(uri))),
    uriScheme: vscode.env.uriScheme,
    notify: msg => { void vscode.window.showInformationMessage(msg); },
    forget: sid => { void s.forgetIfOrphan(sid, existsSync); },
  });
}

/** Registers the sessions webview and keeps it in sync with store, panel state, health and settings. */
function registerPanel(context: vscode.ExtensionContext, s: SessionStore, extensionScript: string): PanelHandle {
  const panel = new PanelState(context.workspaceState);
  void panel.ensureSeenBaseline(Date.now());
  const keys = keyHints(process.platform);
  const enricher = new Enricher(undefined, undefined, undefined, { log });
  const switcher = createSwitcher(s);
  context.subscriptions.push(enricher, switcher);
  let latest: ViewModel | undefined;
  const updated = new vscode.EventEmitter<ViewModel>();
  context.subscriptions.push(updated);

  // Single place that turns current state into a view model.
  const rebuild = (): void => {
    const all = s.all();
    enricher.retain(new Set(all.map(x => x.sessionId)));
    const info = enricher.info();
    const sessions = all.map(x => mergeSubagentDetails(applyInterrupt(x, info.get(x.sessionId)), enricher.subDetails(x.sessionId)));
    const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const tabCards = latest ? [...latest.waiting, ...latest.working].map(c => ({ id: c.id, title: c.title })) : [];
    const activeTabSessionId = activeTab && activeTab.input instanceof vscode.TabInputWebview
      ? matchTabToSession(activeTab.label, activeTab.input.viewType, tabCards) : undefined;
    const ps = panel.get();
    const seenId = autoSeenId({ activeId: switcher.activeId, windowFocused: vscode.window.state.focused, activeTabSessionId, sessions, seen: ps.seen, seenBaseline: ps.seenBaseline });
    if (seenId) void panel.markSeen(seenId, Date.now());
    latest = buildViewModel({
      sessions, info, panel: panel.get(), settings: readPanelSettings(),
      activeId: switcher.activeId, health: currentHealth(), now: Date.now(), keys,
    });
    provider.refresh(latest);
    updated.fire(latest);
  };

  // The highlight follows the tab a click landed in; titles are only a hint for tabs never clicked.
  // Any tab we cannot tie to a session (files, new or unknown Claude tabs) clears it.
  const tabSessions = new TabSessions<vscode.Tab>();
  const activeTabRef = (): TabRef<vscode.Tab> | undefined => {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (!tab) return undefined;
    return { key: tab, label: tab.label, viewType: tab.input instanceof vscode.TabInputWebview ? tab.input.viewType : '' };
  };
  const onTabsChanged = (): void => {
    tabSessions.prune(new Set(vscode.window.tabGroups.all.flatMap(g => g.tabs)));
    if (!latest) return;
    const cards = [...latest.waiting, ...latest.working].map(c => ({ id: c.id, title: c.title }));
    switcher.setActive(tabSessions.resolve(activeTabRef(), cards, switcher.opening));
  };
  // A successful open leaves the session's tab active: bind it, even when no tab event fired (it was already active).
  const onOpened = (id: string): void => {
    const ref = activeTabRef();
    if (ref && isClaudeTab(ref.viewType)) tabSessions.bind(ref.key, id);
    switcher.setActive(id);
  };
  // The store only says "something changed": enrich just the sessions whose state moved (all of them on the first call).
  let enrichSnapshot = new Map<string, string>();
  const enrichChanged = (): void => {
    const { changed, next } = sessionsToEnrich(enrichSnapshot, s.all());
    enrichSnapshot = next;
    for (const x of changed) enricher.request(x);
  };

  const provider: SessionsViewProvider = new SessionsViewProvider(context.extensionUri, {
    // Unknown ids are ignored so the webview cannot grow workspaceState; restore may target a done id the store forgot.
    markDone: async id => { if (!s.get(id)) return; await panel.markDone(id, Date.now()); rebuild(); },
    restore: async id => { await panel.restore(id); rebuild(); },
    toggleSubagents: async id => { if (!s.get(id)) return; await panel.toggleSubagents(id); rebuild(); },
    toggleDoneSection: async () => { await panel.toggleDoneSection(); rebuild(); },
    toggleStaleSection: async () => { await panel.toggleStaleSection(); rebuild(); },
    install: () => installHooks(extensionScript),
    openDocs: () => vscode.env.openExternal(vscode.Uri.parse(HOOKS_DOCS)),
    nextWaiting: () => vscode.commands.executeCommand('claudeSessions.nextWaiting'),
  }, log, rebuild);

  // Keeps "2m ago" labels current.
  const agoTick = setInterval(rebuild, AGO_REFRESH_MS);
  // Polls transcripts that change without hook events (interrupts, ai-title, subagent tokens); the enricher rebuilds on change.
  const pollTick = setInterval(() => {
    for (const x of s.all()) if (needsPeriodicEnrich(x)) enricher.request(x);
  }, RUNNING_POLL_MS);
  context.subscriptions.push(
    provider,
    vscode.window.registerWebviewViewProvider(SessionsViewProvider.viewId, provider, { webviewOptions: { retainContextWhenHidden: false } }),
    provider.onOpen(id => { void switcher.open(id).then(r => log(`open ${id.slice(0, 8)} via ${r}`)); }),
    switcher.onDidChangeActive(rebuild),
    switcher.onDidOpen(id => { onOpened(id); void panel.markSeen(id, Date.now()).then(rebuild); }),
    vscode.window.onDidChangeWindowState(rebuild),
    vscode.window.tabGroups.onDidChangeTabs(onTabsChanged),
    vscode.window.tabGroups.onDidChangeTabGroups(onTabsChanged), // switching split panes changes the active tab too
    s.onDidChange(() => { enrichChanged(); rebuild(); }),
    enricher.onDidChange(rebuild),
    { dispose: onDidChangeHealth(rebuild).dispose },
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('claudeSessions')) rebuild(); }),
    { dispose: () => clearInterval(agoTick) },
    { dispose: () => clearInterval(pollTick) },
  );
  enrichChanged();
  rebuild();
  return { provider, switcher, panel, latest: () => latest, rebuild, onDidUpdate: l => updated.event(l) };
}

export async function activate(context: vscode.ExtensionContext): Promise<ClaudeSessionsApi> {
  const extensionScript = path.join(context.extensionPath, 'dist', 'sessions-hook.js');
  context.subscriptions.push({ dispose: disposeLog });
  log(`activating (VS Code ${vscode.version})`);

  context.subscriptions.push(
    vscode.commands.registerCommand('claudeSessions.installHooks', () => installHooks(extensionScript)),
    vscode.commands.registerCommand('claudeSessions.removeHooks', () => removeHooks()),
  );

  try {
    if (await ensureScriptCurrent(extensionScript)) log('hook script updated');
  } catch (e) {
    log(`ensureScriptCurrent failed: ${errText(e)}`);
  }

  void touchHeartbeat();
  const heartbeat = setInterval(() => { void touchHeartbeat(); }, HOUR_MS);
  context.subscriptions.push({ dispose: () => clearInterval(heartbeat) });

  context.subscriptions.push({ dispose: onDidChangeHealth(h => log(`health: ${h}`)).dispose });
  promptForHooks(extensionScript);

  const folders = (): string[] => (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath);
  const s = new SessionStore(folders);
  store = s;
  context.subscriptions.push(s, { dispose: () => { store = undefined; } });
  let initialLoad = true; // don't log the replay of up to retentionDays of history
  s.onDidChangeStatus(c => { if (!initialLoad) log(`${c.sessionId.slice(0, 8)} ${c.from ?? 'new'} → ${c.to}`); });
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => s.refresh()));

  const retention = retentionDays();
  try {
    const removed = await s.prune(retention);
    if (removed.length) log(`pruned ${removed.length} event file(s) older than ${retention} days`);
  } catch (e) {
    log(`prune failed: ${errText(e)}`);
  }

  const watcher = new EventWatcher(eventsDir(), (sid, lines, reset) => s.ingest(sid, lines, reset), {
    retentionDays: retention,
    onError: e => log(`watcher: ${errText(e)}`),
  });
  context.subscriptions.push(watcher);
  await watcher.start();
  s.livenessTick(Date.now());
  initialLoad = false;
  // Ended sessions whose transcript never existed (opened, never prompted) or was deleted can't be opened: drop them.
  let sweeping = false;
  const sweepOrphans = async (): Promise<void> => {
    if (sweeping) return;
    sweeping = true;
    try {
      const ids = await s.forgetOrphans(existsSync);
      if (ids.length) log(`forgot ${ids.length} ended session(s) without transcript`);
    } catch (e) { log(`orphan sweep failed: ${errText(e)}`); } finally { sweeping = false; }
  };
  void sweepOrphans();
  const liveness = setInterval(() => { s.livenessTick(Date.now()); void sweepOrphans(); }, LIVENESS_MS);
  context.subscriptions.push({ dispose: () => clearInterval(liveness) });

  const handle = registerPanel(context, s, extensionScript);
  registerCommands(context, handle);
  const statusBar = new SessionsStatusBar();
  context.subscriptions.push(statusBar, handle.onDidUpdate(vm => statusBar.update(vm)));
  statusBar.update(handle.latest());

  // Re-reads settings.json (hooks removed/blocked elsewhere), then 'hooks silent': transcripts change but no events arrive.
  const checkSilence = async (): Promise<void> => {
    try {
      await healthTick(() => silenceInputs(folders(), s.all().map(x => x.sessionId)));
    } catch (e) { log(`silence check failed: ${errText(e)}`); }
  };
  void checkSilence();
  const silenceTick = setInterval(() => { void checkSilence(); }, SILENCE_CHECK_MS);
  context.subscriptions.push(
    { dispose: () => clearInterval(silenceTick) },
    vscode.commands.registerCommand('claudeSessions.doctor', async () => {
      const report = await runDoctor({ bundledScript: extensionScript });
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: renderDoctorMarkdown(report) });
      await vscode.window.showTextDocument(doc, { preview: true });
    }),
  );

  log(`watching ${eventsDir()} (${s.all().length} session(s) in this workspace)`);
  return { store: s, currentHealth, onDidChangeHealth };
}

export function deactivate(): void {}
