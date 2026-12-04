import type { CardVM, SubVM, ViewModel } from '../viewModel';
import { filterView, highlight, type FilteredGroup } from './filter';
import { freezeOrder, orderDiffers } from './stableOrder';
import { Animator, capture } from './animate';
import { motionEnabled } from './motion';
import type { FromWebview, ToWebview } from './protocol';
import { badgeText, cardClass, ctxStyle, DeferWhilePressed, fallbackFocusIndex, moveIndex, screenFor, subagentSummary } from './view';

declare function acquireVsCodeApi(): { postMessage(m: FromWebview): void };
const api = acquireVsCodeApi();
const post = (m: FromWebview) => api.postMessage(m);

// Static icon markup only (never session data).
const ICON = {
  arrow: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
  x: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  checkSmall: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  branch: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10c0 4-6 3-10 6"/></svg>',
  agents: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v4M12 11l-6 6M12 11l6 6"/></svg>',
  chev: '<svg class="chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  chevDone: '<svg class="chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
} as const;

const tpl = document.createElement('template');
function icon(name: keyof typeof ICON): Element {
  tpl.innerHTML = ICON[name];
  return tpl.content.firstElementChild!.cloneNode(true) as Element;
}

type Child = Node | string | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else e.setAttribute(k, v);
  }
  for (const c of children) if (c !== undefined && c !== false) e.append(c);
  return e;
}
const btn = (cls: string, act: string, id?: string, attrs: Record<string, string> = {}, ...children: Child[]) =>
  h('button', { type: 'button', class: cls, 'data-act': act, ...(id !== undefined ? { 'data-id': id } : {}), ...attrs }, ...children);

let vm: ViewModel | undefined;
let query = '';
/** Newest state received; `vm` differs from it only in section order while the pointer is over the list. */
let fresh: ViewModel | undefined;
/** Order on screen when the pointer entered the list; set only while hovering (tiles must not move under the pointer). */
let frozenOrder: ViewModel | undefined;

function accept(v: ViewModel): void {
  fresh = v;
  vm = frozenOrder ? freezeOrder(v, frozenOrder) : v;
}

/** State from the extension: rendered with animation. */
function show(v: ViewModel): void {
  accept(v);
  render(true);
}

function enterList(): void { if (!frozenOrder && vm) frozenOrder = vm; }

function leaveList(): void {
  if (!frozenOrder) return;
  frozenOrder = undefined;
  if (!fresh || !vm || !orderDiffers(vm, fresh)) return; // per section, rendered (frozen) order vs fresh
  // The moves held back while hovering play now; a press or a running animation defers them like any state update.
  deliver(fresh);
}

/** Text with the first query match wrapped in the highlight span. */
function hl(text: string): Node {
  const m = highlight(text, query);
  const f = document.createDocumentFragment();
  if (!m) f.append(text);
  else f.append(m.before, h('span', { class: 'hl' }, m.match), m.after);
  return f;
}

// --- persistent skeleton (keeps the filter input, its focus and caret across renders) ---
const nextBtn = btn('text-btn', 'next', undefined, {}, icon('arrow'), 'Next waiting');
const input = h('input', { id: 'q', type: 'search', placeholder: 'Filter sessions', 'aria-label': 'Filter sessions by title or branch', autocomplete: 'off', spellcheck: 'false' });
const clearBtn = btn('clear', 'clear', undefined, { 'aria-label': 'Clear filter', title: 'Clear (Esc)' }, icon('x'));
const filterBar = h('div', { class: 'filter', role: 'search' }, icon('search'), input, clearBtn);
const scroll = h('div', { class: 'scroll' });
const emptyBox = h('div', { class: 'empty' });
const foot = h('div', { class: 'foot' });
const aside = h('aside', { 'aria-label': 'Claude sessions' },
  h('div', { class: 'hdr' }, h('span', { class: 'hdr-t' }, 'CLAUDE SESSIONS'), nextBtn),
  filterBar, scroll, emptyBox, foot);
document.body.append(aside);

function subCard(s: SubVM): HTMLElement {
  return h('div', { class: `sub sub-${s.status}` },
    h('span', { class: 'sub-h' },
      h('span', { class: `dot${s.status === 'running' ? ' pulse' : ''}` }),
      h('b', {}, s.name),
      h('span', { class: 'sub-s' }, s.statusLabel)),
    s.desc !== undefined && h('span', { class: 'sub-d' }, s.desc),
    h('span', { class: 'sub-m' },
      s.model !== undefined && h('span', {}, s.model),
      s.tokensLabel !== undefined && h('span', {}, `${s.tokensLabel} tokens`),
      h('span', { class: 'el' }, s.elapsed)));
}

function card(c: CardVM, compact: boolean, group: string): HTMLElement {
  const ctx = ctxStyle(c);
  const fill = h('span', ctx.bar ? { class: ctx.bar } : {});
  if (!ctx.unknown) fill.style.width = `${ctx.width}%`; // CSSOM, allowed by the CSP
  const main = btn('card-btn', 'open', c.id, { 'aria-label': `Open session ${c.title}, ${c.statusLabel}${c.unread ? ', unread' : ''}` },
    h('span', { class: `st s-${c.status}`, ...(c.pendingTool ? { title: `Waiting for approval: ${c.pendingTool}` } : {}) },
      h('span', { class: `dot${c.status === 'working' ? ' pulse' : ''}${(c.status === 'yourturn' || c.status === 'approval') && !c.unread ? ' seen' : ''}` }),
      c.statusLabel,
      ...(c.origin ? [h('span', { class: 'origin', title: `Session started in ${c.origin}` }, c.origin)] : []),
      h('span', { class: 'ago' }, c.ago)),
    h('span', { class: 'title' }, hl(c.title)),
    h('span', { class: 'ctx' },
      h('span', { class: 'ctx-l' },
        h('span', {}, 'Context ', h('span', { class: `ctx-v ${ctx.text}` }, c.ctxLabel)),
        h('span', {}, c.tokensLabel)),
      h('span', { class: `bar${ctx.unknown ? ' unknown' : ''}` }, fill)),
    !compact && c.modelLabel !== undefined && h('span', { class: 'meta' }, c.modelLabel),
    !compact && c.branch !== undefined && h('span', { class: 'branch' }, icon('branch'), h('span', { class: 'b' }, hl(c.branch))));

  const subs = h('div', { class: 'subs' });
  if (c.totalSubs > 0) {
    subs.append(btn(`text-btn subs-btn ${c.runningSubs ? 'c-working' : 'c-muted'}`, 'subs', c.id, { 'aria-expanded': String(c.subsOpen) },
      icon('chev'), icon('agents'), subagentSummary(c.runningSubs), h('span', { class: 'tot' }, `${c.totalSubs} total`)));
    if (c.subsOpen) subs.append(h('div', { class: 'sublist' }, ...c.subs.map(subCard)));
  } else {
    subs.append(h('span', { class: 'nosubs' }, icon('agents'), 'No subagents'));
  }

  return h('div', { class: cardClass(c), 'data-k': `c:${c.id}`, 'data-g': group }, main, subs,
    btn('done-btn', 'done', c.id, { 'aria-label': `Mark ${c.title} as done`, title: 'Mark as done' }, icon('check')));
}

function section(name: string, key: string, list: CardVM[], count: [number, number], q: string, first: boolean, compact: boolean): Node[] {
  const out: Node[] = [h('div', { class: `sec${first ? '' : ' gap'}`, 'data-k': `h:${key}` }, name, ' ', h('span', { class: 'badge' }, badgeText(count, q)))];
  if (list.length) out.push(...list.map(c => card(c, compact, key)));
  else if (q && count[1] > 0) out.push(h('div', { class: 'nomatch', 'data-k': `nm:${key}` }, 'No matching sessions'));
  return out;
}

/** The collapsible card group (Stale; the only one): a toggle header like Done; nothing at all while the group has no sessions. */
function collapsibleSection(g: FilteredGroup, q: string, compact: boolean): Node[] {
  if (g.count[1] === 0) return [];
  const out: Node[] = [btn('text-btn done-hdr', 'toggleStale', undefined, { 'aria-expanded': String(g.open), 'data-k': `h:${g.key}` },
    icon('chevDone'), `${g.title} `, h('span', { class: 'badge' }, badgeText(g.count, q)))];
  if (g.open) out.push(...g.cards.map(c => card(c, compact, g.key)));
  return out;
}

function sessionsContent(v: ViewModel): Node[] {
  const f = filterView(v, query, v.doneOpen);
  const out = [
    ...f.groups.flatMap((g, i) => g.collapsible ? collapsibleSection(g, f.query, v.compact)
      : section(g.title, g.key, g.cards, g.count, f.query, i === 0, v.compact)),
    btn('text-btn done-hdr', 'toggleDone', undefined, { 'aria-expanded': String(f.doneOpen), 'data-k': 'h:done' },
      icon('chevDone'), 'DONE ', h('span', { class: 'badge' }, badgeText(f.counts.done, f.query))),
  ];
  if (f.doneOpen) {
    for (const d of f.done) {
      out.push(h('div', { class: 'done-row', 'data-k': `d:${d.id}` },
        h('span', { class: 'ok' }, icon('checkSmall')),
        h('span', { class: 't' }, hl(d.title)),
        h('span', { class: 'started', title: d.startedTitle }, d.started),
        btn('restore', 'restore', d.id, { 'aria-label': `Restore ${d.title}` }, 'Restore')));
    }
  }
  return out;
}

function setupContent(screen: 'install' | 'blocked' | 'empty'): (Node | string)[] {
  if (screen === 'install') {
    return [h('b', {}, 'Connect Claude Code'),
      'Claude Sessions needs hooks in ~/.claude/settings.json to see your sessions. Nothing is written until you click Install, and a backup is made first.',
      btn('primary', 'install', undefined, {}, 'Install hooks'),
      h('span', {}, 'Sessions that are already running appear from their next step onward.')];
  }
  if (screen === 'blocked') {
    return [h('b', {}, 'Hooks are turned off'),
      'Your Claude Code settings disable hooks (disableAllHooks or allowManagedHooksOnly), so Claude Sessions cannot see your sessions. Allow hooks in your Claude Code settings, then reload the window.',
      btn('link', 'docs', undefined, {}, 'How Claude Code hooks work')];
  }
  return [h('b', {}, 'No sessions in this workspace yet'),
    'Start a conversation in Claude Code and it appears here as soon as Claude takes its first step.'];
}

/** Real cards only: a done card's ghost (still sliding out) is a `.card` too. */
const CARD = '.card:not(.ghost)';
const CARD_BTN = `${CARD} > .card-btn`;

interface FocusKey { act: string; id?: string; cardIndex: number }

/** Identifies the focused button (and the position of its card) so focus can be put back after the DOM is rebuilt. */
function focusKey(): FocusKey | undefined {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || !scroll.contains(a) || !a.dataset.act) return undefined;
  const cardEl = a.closest('.card');
  const cardIndex = cardEl ? Array.from(scroll.querySelectorAll(CARD)).indexOf(cardEl) : -1;
  return { act: a.dataset.act, id: a.dataset.id, cardIndex };
}

/** Refocuses the same button; if it vanished, the card now at its position, else the filter input. */
function restoreFocus(k: FocusKey | undefined): void {
  if (!k) return;
  for (const e of Array.from(scroll.querySelectorAll<HTMLElement>('[data-act]'))) {
    if (e.dataset.act === k.act && e.dataset.id === k.id) { e.focus({ preventScroll: true }); return; }
  }
  const cards = Array.from(scroll.querySelectorAll<HTMLElement>(CARD_BTN));
  const i = fallbackFocusIndex(k.cardIndex, cards.length);
  if (i >= 0) cards[i].focus({ preventScroll: true });
  else if (!filterBar.hidden) input.focus({ preventScroll: true });
}

/**
 * Rebuilds the list. `animate` is set only for state changes (never for filtering, so typing stays instant);
 * any render first stops a running animation and takes the newest state that waited for it.
 */
function render(animate = false): void {
  animator.cancel();
  const queued = settleGate.release();
  if (queued) accept(queued);
  if (!vm) return;
  const screen = screenFor(vm);
  const sessions = screen === 'sessions';
  const before = animate && sessions && !scroll.hidden && motionEnabled(vm.animations, reducedMotion.matches, document.hidden)
    ? capture(scroll) : undefined;
  filterBar.hidden = !sessions;
  scroll.hidden = !sessions;
  emptyBox.hidden = sessions;
  clearBtn.hidden = !query;

  if (sessions) {
    const focus = focusKey();
    const top = scroll.scrollTop;
    scroll.replaceChildren(...sessionsContent(vm));
    scroll.scrollTop = top;
    restoreFocus(focus);
    if (before && animator.play(scroll, before, top, vm.sweepMs, vm.sparkle, onSettled)) settleGate.press();
  } else {
    frozenOrder = undefined;
    emptyBox.replaceChildren(...setupContent(screen));
  }

  const hint = (key: string, label: string) => h('span', {}, h('kbd', {}, key), ` ${label}`);
  foot.replaceChildren(hint(vm.keys.next, 'next session'), hint(vm.keys.nextWaiting, 'next waiting'), hint(vm.keys.markDone, 'mark done'));
}

const animator = new Animator();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** Holds state that arrives mid-animation (e.g. the ago tick) until the animation ends; the newest wins. */
const settleGate = new DeferWhilePressed<ViewModel>();
function onSettled(): void {
  const q = settleGate.release();
  if (q) deliver(q);
}

/** Routes state from the extension through both gates: a press in progress, then a running animation. */
function deliver(v: ViewModel): void {
  const now = pressGate.offer(v);
  const go = now && settleGate.offer(now);
  if (go) show(go);
}

function focusFilter(): void {
  if (filterBar.hidden) return;
  input.focus();
  input.select();
}

function setQuery(q: string): void {
  query = q;
  if (input.value !== q) input.value = q;
  render();
}

input.addEventListener('input', () => { query = input.value; render(); });

aside.addEventListener('click', e => {
  const b = (e.target as Element | null)?.closest<HTMLElement>('[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case 'open': if (id) post({ type: 'open', sessionId: id }); break;
    case 'done': if (id) post({ type: 'markDone', sessionId: id }); break;
    case 'restore': if (id) post({ type: 'restore', sessionId: id }); break;
    case 'subs': if (id) post({ type: 'toggleSubagents', sessionId: id }); break;
    case 'toggleDone': if (!query.trim()) post({ type: 'toggleDoneSection' }); break; // inert while filtering
    case 'toggleStale': if (!query.trim()) post({ type: 'toggleStaleSection' }); break; // inert while filtering
    case 'clear': setQuery(''); input.focus(); break;
    case 'next': post({ type: 'nextWaiting' }); break;
    case 'install': post({ type: 'install' }); break;
    case 'docs': post({ type: 'openDocs' }); break;
  }
});

document.addEventListener('keydown', e => {
  const t = e.target as HTMLElement | null;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); focusFilter(); return; }
  if (e.key === '/' && t?.tagName !== 'INPUT' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); focusFilter(); return; }
  if (e.key === 'Escape' && (t === input || query)) { e.preventDefault(); setQuery(''); input.focus(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const cards = Array.from(scroll.querySelectorAll<HTMLElement>(CARD_BTN));
    if (t === input) {
      if (e.key === 'ArrowDown' && cards.length) { e.preventDefault(); cards[0].focus(); }
      return;
    }
    if (!t?.classList.contains('card-btn')) return;
    e.preventDefault();
    const i = moveIndex(cards.indexOf(t), cards.length, e.key);
    if (i >= 0) cards[i].focus();
  }
});

// While hovering the list, new state keeps the order on screen. pointermove covers a list that appears under a resting pointer.
scroll.addEventListener('pointerenter', enterList);
scroll.addEventListener('pointermove', () => { if (!frozenOrder) enterList(); });
scroll.addEventListener('pointerleave', leaveList);
// blur/hide do not unfreeze: the pointer is still logically over the list, and reshuffling under it would cause mis-clicks on return.
// leaveList is idempotent, so these only unfreeze when the pointer is verifiably outside (a pointerleave missed while away).
const leaveIfPointerOutside = (): void => { if (frozenOrder && !scroll.matches(':hover')) leaveList(); };
scroll.addEventListener('pointercancel', leaveIfPointerOutside);
window.addEventListener('focus', leaveIfPointerOutside);
document.addEventListener('visibilitychange', () => { if (!document.hidden) leaveIfPointerOutside(); });

// Re-rendering swaps the node under the pointer; between pointerdown and pointerup that swallows the click.
// So state that arrives while pressed waits for the release (rendered after the click has dispatched).
const pressGate = new DeferWhilePressed<ViewModel>();
aside.addEventListener('pointerdown', () => pressGate.press());
const onRelease = (): void => {
  const queued = pressGate.release();
  if (queued) setTimeout(() => deliver(queued), 0);
};
window.addEventListener('pointerup', onRelease);
window.addEventListener('pointercancel', onRelease);
// A release outside the webview never reaches us; don't hold updates back forever.
window.addEventListener('blur', onRelease);
document.documentElement.addEventListener('pointerleave', onRelease);

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const m = e.data;
  if (m?.type === 'state') deliver(m.vm);
  else if (m?.type === 'focusFilter') focusFilter();
});

post({ type: 'ready' });
