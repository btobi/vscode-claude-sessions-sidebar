import type { SparkleStyle } from '../types';

/** Timings and pure decisions for list animations (no DOM, so it is unit-testable). */
export const MOTION = {
  /** New card slides in from the left. */
  enterMs: 600,
  /** Cards glide to their new place; a card changing section travels there; a done card slides out. */
  moveMs: 400,
  /** The hole a moved or done card left behind closes after the move phase. */
  gapMs: 400,
  gapPauseMs: 0,
  ease: 'cubic-bezier(.2,.8,.2,1)',
  gapEase: 'cubic-bezier(.45,0,.25,1)',
} as const;

/**
 * A card that just turned unread: a streak of its status colour sweeps left to right and fades into the glow.
 * Its duration is the `sweepDurationMs` setting, clamped to 0..3000 ms; 0 (or a non-number) turns it off / falls back to 400.
 */
export function sweepDuration(ms: unknown): number {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 400;
  return Math.round(Math.min(3000, Math.max(0, ms)));
}

export type { SparkleStyle };
const STYLES: readonly SparkleStyle[] = ['off', 'glitter', 'ping', 'levelUp'];
export function sparkleStyle(v: unknown): SparkleStyle {
  return STYLES.includes(v as SparkleStyle) ? (v as SparkleStyle) : 'ping';
}

/** Deterministic random numbers, so a card plays the same sparkle every time. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Glowing four-point stars left in the band's wake: `x`/`y` are fractions of the card, `size` px, `rot` deg, `drift` px upwards, `life` ms. */
export const STARS: readonly { x: number; y: number; size: number; big: boolean; rot: number; drift: number; life: number }[] = (() => {
  const r = seeded(7), n = 11;
  return Array.from({ length: n }, (_, i) => {
    const x = Math.min(0.97, Math.max(0.03, (i + 0.5) / n + (r() - 0.5) * 0.06));
    const y = (i % 2 ? 0.62 : 0.28) + (r() - 0.5) * 0.3;
    const big = r() < 0.3;
    return { x, y, big, size: Math.round(big ? 11 + r() * 4 : 6 + r() * 3), rot: Math.round((r() - 0.5) * 40), drift: 4 + r() * 6, life: Math.round(650 + r() * 200) };
  });
})();

/** Tiny twinkling dots between the stars: `rise` px upwards, `lag` ms after the band passes. */
export const MOTES: readonly { x: number; y: number; rise: number; life: number; lag: number }[] = (() => {
  const r = seeded(23);
  return Array.from({ length: 16 }, () => ({
    x: 0.02 + r() * 0.96, y: 0.1 + r() * 0.8, rise: 6 + r() * 10, life: Math.round(450 + r() * 300), lag: Math.round(r() * 60),
  }));
})();

/** `levelUp`: stars flung out of the status dot; `angle` rad, `dist` px, `size` px, `life` ms. */
export const BURST: readonly { angle: number; dist: number; size: number; life: number }[] = (() => {
  const r = seeded(41), n = 10;
  return Array.from({ length: n }, (_, i) => ({
    angle: (i / n) * Math.PI * 2 + r() * 0.5, dist: 18 + r() * 22, size: Math.round(5 + r() * 5), life: Math.round(600 + r() * 150),
  }));
})();

/** Reward beat (`ping`, `levelUp`) when the band leaves the card. */
export const SPARKLE = { pingMs: 420, ringMs: 520, ringGapMs: 90, ringStepMs: 120, flashMs: 700, bounceMs: 360 } as const;

/** When (ms after the sweep starts) the band's centre is over card-x fraction `x`; the band travels linearly. */
export function bandAt(x: number, sweepMs: number): number {
  return Math.round((sweepMs * (x + 0.5)) / 2);
}

/** How long (ms after the sweep starts) the whole effect runs; the list is held until then. */
export function sparkleEnd(style: SparkleStyle, sweepMs: number): number {
  if (style === 'off') return sweepMs;
  let end = sweepMs;
  for (const s of STARS) end = Math.max(end, bandAt(s.x, sweepMs) + s.life);
  for (const m of MOTES) end = Math.max(end, bandAt(m.x, sweepMs) + m.lag + m.life);
  if (style === 'glitter') return end;
  const beat = bandAt(1, sweepMs);
  end = Math.max(end, beat + SPARKLE.flashMs, beat + SPARKLE.pingMs, beat + SPARKLE.ringGapMs + SPARKLE.ringMs + SPARKLE.ringStepMs);
  if (style === 'ping') return end;
  for (const b of BURST) end = Math.max(end, beat + b.life);
  return Math.max(end, beat + SPARKLE.bounceMs);
}

export function motionEnabled(setting: boolean, reducedMotion: boolean, hidden: boolean): boolean {
  return setting && !reducedMotion && !hidden;
}

/** Where a keyed element sits: `group` is the section key for cards, undefined for headers and rows; `unread` marks a glowing card. */
export interface Placed { group?: string; unread?: boolean }

export interface LayoutDiff { entered: string[]; moved: string[]; left: string[] }

export function diffLayout(before: Map<string, Placed>, after: Map<string, Placed>): LayoutDiff {
  const entered: string[] = [];
  const moved: string[] = [];
  for (const [k, p] of after) {
    const b = before.get(k);
    if (!b) entered.push(k);
    else if (b.group !== undefined && p.group !== undefined && b.group !== p.group) moved.push(k);
  }
  const left = [...before.keys()].filter(k => !after.has(k));
  return { entered, moved, left };
}

/** Cards whose glow just started: unread now and either not unread before or new. Empty on the first render (nothing before). */
export function glowStarts(before: Map<string, Placed>, after: Map<string, Placed>): string[] {
  if (!before.size) return [];
  return [...after].filter(([k, p]) => k.startsWith('c:') && p.unread && !before.get(k)?.unread).map(([k]) => k);
}
