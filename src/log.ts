import * as vscode from 'vscode';

let channel: vscode.OutputChannel | undefined;

/** Appends a timestamped line to the "Claude Sessions" Output channel. */
export function log(msg: string): void {
  channel ??= vscode.window.createOutputChannel('Claude Sessions');
  channel.appendLine(`[${new Date().toISOString()}] ${msg}`);
}

export function disposeLog(): void {
  channel?.dispose();
  channel = undefined;
}
