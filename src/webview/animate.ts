import { diffLayout, glowStarts, MOTION, sparkleEnd, type Placed, type SparkleStyle } from './motion';
import { playSparkle } from './sparkle';

/** Layout of the keyed direct children of a list root, captured before a re-render. */
export interface Snapshot {
  rects: Map<string, DOMRect>;
  placed: Map<string, Placed>;
  /** Key of the next keyed sibling, used to put a spacer where a card used to be. */
  next: Map<string, string | undefined>;
  els: Map<string, HTMLElement>;
}

/** `measure: false` skips the layout reads when only keys and groups are needed. */
export function capture(root: HTMLElement, measure = true): Snapshot {
  const s: Snapshot = { rects: new Map(), placed: new Map(), next: new Map(), els: new Map() };
  let prev: string | undefined;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(':scope > [data-k]'))) {
    const k = el.dataset.k!;
    if (measure) s.rects.set(k, el.getBoundingClientRect());
    s.placed.set(k, { group: el.dataset.g, unread: el.classList.contains('unread') });
    s.els.set(k, el);
    if (prev !== undefined) s.next.set(prev, k);
    prev = k;
  }
  return s;
}

/** Header that follows a section; a spacer for a card that left the section goes before it when its old neighbour is gone. */
const HEADER_AFTER: Record<string, string> = { waiting: 'h:working', working: 'h:done', current: 'h:stale', stale: 'h:done' };

/** A done card's stand-in: looks like the old card, but nothing in it can be clicked, focused, found or read out. */
function ghostOf(el: HTMLElement): HTMLElement {
  const g = el.cloneNode(true) as HTMLElement;
  for (const n of [g, ...Array.from(g.querySelectorAll<HTMLElement>('*'))]) {
    for (const a of Array.from(n.attributes)) if (a.name.startsWith('data-') || a.name === 'id') n.removeAttribute(a.name);
  }
  g.classList.add('ghost');
  g.inert = true;
  g.setAttribute('aria-hidden', 'true');
  return g;
}

/**
 * Plays the transition from a captured layout to the current one (FLIP): cards that changed section travel to their new place
 * and cards that left slide out, while a spacer holds their old place open; then the spacers collapse. New cards slide in.
 */
export class Animator {
  private gen = 0;
  private anims: Animation[] = [];
  private temp: HTMLElement[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** Stops everything at once and removes spacers and ghosts; a pending onDone never fires. */
  cancel(): void {
    this.gen++;
    clearTimeout(this.timer);
    for (const a of this.anims) a.cancel();
    for (const t of this.temp) t.remove();
    this.anims = [];
    this.temp = [];
  }

  /**
   * Returns false when nothing was animated (onDone is then never called). `scrollTop` is re-applied once the spacers are in,
   * since a list that got shorter has already clamped it.
   */
  play(root: HTMLElement, before: Snapshot, scrollTop: number, sweepMs: number, sparkle: SparkleStyle, onDone: () => void): boolean {
    this.cancel();
    if (!before.placed.size) return false;
    const gen = this.gen;
    const now = capture(root, false);
    const diff = diffLayout(before.placed, now.placed);

    const spacers: HTMLElement[] = [];
    for (const k of [...diff.moved, ...diff.left]) {
      const group = before.placed.get(k)!.group;
      if (group === undefined) continue; // only cards leave holes
      const nextK = before.next.get(k);
      let anchor = nextK !== undefined ? now.els.get(nextK) : undefined;
      if (anchor && anchor.dataset.g !== undefined && anchor.dataset.g !== group) anchor = undefined;
      anchor ??= now.els.get(HEADER_AFTER[group] ?? '') ?? now.els.get('h:done'); // Stale's header is absent while it is empty
      const sp = document.createElement('div');
      sp.className = 'spacer';
      sp.style.height = `${before.rects.get(k)!.height}px`;
      root.insertBefore(sp, anchor ?? null);
      spacers.push(sp);
      this.temp.push(sp);
    }

    if (spacers.length) root.scrollTop = scrollTop;
    const rootRect = root.getBoundingClientRect();
    for (const k of diff.left) {
      const old = before.els.get(k)!;
      if (before.placed.get(k)!.group === undefined) continue; // rows and headers just disappear
      const r = before.rects.get(k)!;
      const g = ghostOf(old);
      g.style.top = `${r.top - rootRect.top + root.scrollTop}px`;
      g.style.left = `${r.left - rootRect.left + root.scrollLeft}px`;
      g.style.width = `${r.width}px`;
      root.append(g);
      this.temp.push(g);
      this.anims.push(g.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateX(110%)', opacity: 0 }],
        { duration: MOTION.moveMs, easing: 'ease-in', fill: 'forwards' }));
    }

    const entered = new Set(diff.entered.filter(k => k.startsWith('c:'))); // only cards slide in
    for (const [k, el] of now.els) {
      const old = before.rects.get(k);
      if (old) {
        const dy = old.top - el.getBoundingClientRect().top;
        if (Math.abs(dy) > 0.5) {
          this.anims.push(el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: MOTION.moveMs, easing: MOTION.ease }));
        }
      } else if (entered.has(k)) {
        this.anims.push(el.animate([{ transform: 'translateX(-110%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: MOTION.enterMs, delay: MOTION.moveMs / 2, easing: MOTION.ease, fill: 'backwards' }));
      }
    }

    for (const sp of spacers) {
      this.anims.push(sp.animate([{ height: sp.style.height, marginBottom: '0px' }, { height: '0px', marginBottom: '-6px' }],
        { duration: MOTION.gapMs, delay: MOTION.moveMs + MOTION.gapPauseMs, easing: MOTION.gapEase, fill: 'forwards' }));
    }

    // A card whose glow just started gets a streak of light once its move or slide-in is (mostly) done.
    const sweeps = sweepMs > 0 ? glowStarts(before.placed, now.placed) : [];
    let sweepEnd = 0;
    for (const k of sweeps) {
      const el = now.els.get(k)!;
      const delay = entered.has(k) ? MOTION.moveMs / 2 + MOTION.enterMs : MOTION.moveMs / 2;
      const run = playSparkle(el, sparkle, sweepMs, delay);
      this.anims.push(...run.anims);
      this.temp.push(...run.temp);
      sweepEnd = Math.max(sweepEnd, delay + sparkleEnd(sparkle, sweepMs));
    }

    if (!this.anims.length) { this.cancel(); return false; }
    // A timer, not Animation.finished: a hidden webview can pause the animation timeline, and the list must not stay held back.
    const total = Math.max(MOTION.moveMs,
      spacers.length ? MOTION.moveMs + MOTION.gapPauseMs + MOTION.gapMs : 0,
      entered.size ? MOTION.moveMs / 2 + MOTION.enterMs : 0,
      sweepEnd);
    this.timer = setTimeout(() => {
      if (gen !== this.gen) return;
      this.cancel();
      onDone();
    }, total + 30);
    return true;
  }
}
