import * as vscode from 'vscode';
import { statusBarContent } from './statusBarText';
import type { ViewModel } from './viewModel';

export class SessionsStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);

  constructor() {
    this.item.command = 'claudeSessions.focus';
    this.item.name = 'Claude Sessions';
  }

  update(vm: ViewModel | undefined): void {
    if (!vm) { this.item.hide(); return; }
    const c = statusBarContent(vm);
    this.item.text = c.text;
    this.item.tooltip = c.tooltip;
    this.item.color = c.warn ? new vscode.ThemeColor('charts.orange') : undefined;
    this.item.show();
  }

  dispose(): void { this.item.dispose(); }
}
