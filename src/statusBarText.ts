import type { ViewModel } from './viewModel';

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

export interface StatusBarContent { text: string; tooltip: string; warn: boolean }

/** Pure (no vscode import, unit-testable): what the status bar item shows for a view model. */
export function statusBarContent(vm: ViewModel): StatusBarContent {
  const health = vm.health as string; // 'silent' is added to Health by a parallel task
  if (health === 'noHooks') return { text: '$(warning) Claude Sessions: hooks not installed', tooltip: 'Claude Sessions: hooks are not installed. Click to open the panel.', warn: false };
  if (health === 'blocked') return { text: '$(warning) Claude Sessions: hooks blocked', tooltip: 'Claude Sessions: hooks are disabled in your Claude Code settings.', warn: false };
  if (health === 'silent') return { text: '$(warning) Claude Sessions: hooks silent', tooltip: 'Claude Sessions: hooks are installed but no events arrive.', warn: false };
  const subs = [...vm.waiting, ...vm.working].reduce((n, c) => n + c.runningSubs, 0);
  const text = `$(comment-discussion) ${vm.waiting.length} waiting · ${vm.working.length} working · ${plural(subs, 'subagent')}`;
  const tooltip = vm.waiting.length ? `Waiting:\n${vm.waiting.map(c => `${c.title} (${c.statusLabel})`).join('\n')}` : 'No sessions waiting';
  return { text, tooltip, warn: vm.waiting.length > 0 };
}
