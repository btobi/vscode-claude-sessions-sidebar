import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { latestThrottle } from '../util/throttle';
import type { ViewModel } from '../viewModel';
import { dispatchWebviewMessage, type ToWebview, type WebviewActions } from './protocol';

/** At most 4 state posts per second. */
const REFRESH_MS = 250;

/** Everything the webview can ask for except `open` (exposed as `onOpen`) and `ready` (handled here). */
export type PanelActions = Omit<WebviewActions, 'open' | 'ready'>;

export class SessionsViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'claudeSessions.panel';

  private view: vscode.WebviewView | undefined;
  private latest: ViewModel | undefined;
  private pendingFocus = false;
  private readonly openEmitter = new vscode.EventEmitter<string>();
  private readonly throttle = latestThrottle<ViewModel>(vm => this.post({ type: 'state', vm }), REFRESH_MS);

  /** A card (or "Next waiting") was clicked; carries the session id. */
  readonly onOpen: vscode.Event<string> = this.openEmitter.event;

  /**
   * @param onReady called whenever a (re)created webview asks for state, so the caller can rebuild a fresh view model.
   */
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly actions: PanelActions,
    private readonly log: (msg: string) => void,
    private readonly onReady: () => void = () => {},
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.html = this.html(view.webview, dist);
    view.webview.onDidReceiveMessage(m => this.onMessage(m));
    view.onDidDispose(() => { if (this.view === view) this.view = undefined; });
  }

  /** Sends a new view model to the webview (throttled to <= 4/s; the latest wins). */
  refresh(vm: ViewModel): void {
    this.latest = vm;
    if (this.view) this.throttle.call(vm);
  }

  /** Reveals the panel and focuses its filter field. */
  focusFilter(): void {
    this.pendingFocus = true; // delivered on `ready` if the webview is being (re)created
    if (this.view) {
      this.view.show(false);
      void this.post({ type: 'focusFilter' }).then(ok => { if (ok) this.pendingFocus = false; });
    }
  }

  dispose(): void {
    this.throttle.dispose();
    this.openEmitter.dispose();
  }

  private async onMessage(raw: unknown): Promise<void> {
    try {
      const ok = await dispatchWebviewMessage(raw, {
        ...this.actions,
        open: id => this.openEmitter.fire(id),
        ready: () => this.ready(),
      });
      if (!ok) this.log('webview: ignored malformed message');
    } catch (e) {
      this.log(`webview action failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private ready(): void {
    this.onReady(); // normally calls refresh() with a fresh model
    if (this.latest) this.throttle.call(this.latest); // coalesces with that refresh
    if (this.pendingFocus) { this.pendingFocus = false; void this.post({ type: 'focusFilter' }); }
  }

  private post(m: ToWebview): Thenable<boolean> {
    return this.view?.webview.postMessage(m) ?? Promise.resolve(false);
  }

  private html(webview: vscode.Webview, dist: vscode.Uri): string {
    const nonce = randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'));
    const styles = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'styles.css'));
    const csp = `default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${styles}">
<title>Claude Sessions</title>
</head>
<body>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}
