import * as vscode from 'vscode';
import { nextId, nextWaitingId } from './navigation';
import type { PanelHandle } from './extension';
import type { ViewModel } from './viewModel';

async function focusPanel(): Promise<void> {
  await vscode.commands.executeCommand('claudeSessions.panel.focus');
}

/** Registers the navigation and panel commands. Install/remove/doctor are registered elsewhere. */
export function registerCommands(context: vscode.ExtensionContext, handle: PanelHandle): void {
  const go = (pick: (vm: ViewModel, active: string | undefined) => string | undefined) => (): void => {
    const vm = handle.latest();
    if (!vm) return;
    const id = pick(vm, handle.switcher.activeId);
    if (id) void handle.switcher.open(id);
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('claudeSessions.next', go((vm, a) => nextId(vm, a, 1))),
    vscode.commands.registerCommand('claudeSessions.previous', go((vm, a) => nextId(vm, a, -1))),
    vscode.commands.registerCommand('claudeSessions.nextWaiting', go((vm, a) => nextWaitingId(vm, a))),
    vscode.commands.registerCommand('claudeSessions.markActiveDone', async () => {
      const id = handle.switcher.activeId;
      if (!id) { void vscode.window.showInformationMessage('No active Claude session to mark done.'); return; }
      await handle.panel.markDone(id, Date.now());
      handle.rebuild();
    }),
    vscode.commands.registerCommand('claudeSessions.focus', focusPanel),
    vscode.commands.registerCommand('claudeSessions.focusFilter', async () => {
      await focusPanel();
      handle.provider.focusFilter();
    }),
  );
}
