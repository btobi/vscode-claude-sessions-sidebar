import type { CardVM, ViewModel } from '../viewModel';

/** DOM-free render decisions for the webview (kept here so they can be unit-tested in node). */

export type Screen = 'install' | 'blocked' | 'empty' | 'sessions';

/** Setup states win over the empty state; any other health (e.g. 'silent') renders like 'ok'. */
export function screenFor(vm: ViewModel): Screen {
  if (vm.health === 'noHooks') return 'install';
  if (vm.health === 'blocked') return 'blocked';
  return vm.empty ? 'empty' : 'sessions';
}

/** CSS colour classes and bar width (%) for a card's context row. */
export function ctxStyle(c: CardVM): { bar?: string; text: string; width: number; unknown: boolean } {
  if (c.ctxPct === undefined || c.ctxLevel === 'unknown') return { bar: undefined, text: 'c-muted', width: 100, unknown: true };
  const width = Math.max(0, Math.min(100, c.ctxPct));
  if (c.ctxLevel === 'split') return { bar: 'c-red', text: 'c-red-text', width, unknown: false };
  if (c.ctxLevel === 'warn') return { bar: 'c-yourturn', text: 'c-yourturn', width, unknown: false };
  return { bar: 'c-neutral', text: 'c-fg', width, unknown: false };
}

/** Card classes: `unread` (only ever set for yourturn/approval, see seen.ts) adds a glow in the card's status colour. */
export function cardClass(c: CardVM): string {
  return `card${c.active ? ' active' : ''}${c.unread ? ` unread unread-${c.status}` : ''}`;
}

export function subagentSummary(running: number): string {
  if (running === 0) return 'No subagents running';
  return `${running} subagent${running === 1 ? '' : 's'} running`;
}

/** Section badge: total, or matches/total while filtering. */
export function badgeText([matches, total]: [number, number], query: string): string {
  return query ? `${matches}/${total}` : String(total);
}

/**
 * Holds back state updates while a pointer is pressed in the panel, so the node under the pointer
 * is not replaced between mousedown and mouseup (which would swallow the click). Latest value wins.
 */
export class DeferWhilePressed<T> {
  private pressed = false;
  private queued: { v: T } | undefined;

  /** Returns the value to render now, or undefined when it was queued until release. */
  offer(v: T): T | undefined {
    if (!this.pressed) return v;
    this.queued = { v };
    return undefined;
  }

  press(): void { this.pressed = true; }

  /** Ends the press; returns the queued value to render, if any. */
  release(): T | undefined {
    this.pressed = false;
    const q = this.queued;
    this.queued = undefined;
    return q?.v;
  }
}

/**
 * Card to focus when the focused card vanished: the one now at its old position (i.e. the next card),
 * else the last card; -1 (focus the filter) when there are no cards or the position is unknown.
 */
export function fallbackFocusIndex(oldIndex: number, length: number): number {
  if (oldIndex < 0 || length === 0) return -1;
  return Math.min(oldIndex, length - 1);
}

/** New focus index for ↑/↓ among `length` card buttons; no wrapping, -1 when there are none. */
export function moveIndex(current: number, length: number, key: 'ArrowUp' | 'ArrowDown'): number {
  if (length === 0) return -1;
  if (current < 0) return key === 'ArrowDown' ? 0 : length - 1;
  return Math.max(0, Math.min(length - 1, current + (key === 'ArrowDown' ? 1 : -1)));
}
