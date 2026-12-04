import { describe, it, expect } from 'vitest';
import { bandAt, BURST, diffLayout, glowStarts, MOTES, MOTION, motionEnabled, SPARKLE, sparkleEnd, sparkleStyle, STARS, sweepDuration, type Placed, type SparkleStyle } from '../../src/webview/motion';

const m = (o: Record<string, string | undefined>): Map<string, Placed> => new Map(Object.entries(o).map(([k, g]) => [k, { group: g }]));

describe('motionEnabled', () => {
  it('is false when any of setting off / reduced motion / hidden', () => {
    expect(motionEnabled(true, false, false)).toBe(true);
    expect(motionEnabled(false, false, false)).toBe(false);
    expect(motionEnabled(true, true, false)).toBe(false);
    expect(motionEnabled(true, false, true)).toBe(false);
  });
});

describe('diffLayout', () => {
  it('new card is entered', () => {
    expect(diffLayout(m({ 'c:a': 'working' }), m({ 'c:a': 'working', 'c:n': 'working' }))).toEqual({ entered: ['c:n'], moved: [], left: [] });
  });
  it('section change is moved, not entered/left', () => {
    expect(diffLayout(m({ 'c:a': 'working' }), m({ 'c:a': 'waiting' }))).toEqual({ entered: [], moved: ['c:a'], left: [] });
  });
  it('done card is left', () => {
    expect(diffLayout(m({ 'c:a': 'waiting', 'c:b': 'waiting' }), m({ 'c:b': 'waiting' }))).toEqual({ entered: [], moved: [], left: ['c:a'] });
  });
  it('headers never count as moved', () => {
    expect(diffLayout(m({ 'h:working': undefined }), m({ 'h:working': undefined }))).toEqual({ entered: [], moved: [], left: [] });
  });
});

describe('MOTION', () => {
  it('matches the agreed timings', () => {
    expect(MOTION.enterMs).toBe(600);
    expect(MOTION.moveMs).toBe(400);
    expect(MOTION.gapMs).toBe(400);
    expect(MOTION.gapPauseMs).toBe(0);
  });
});

describe('glowStarts', () => {
  const u = (o: Record<string, boolean>): Map<string, Placed> => new Map(Object.entries(o).map(([k, unread]) => [k, { group: 'current', unread }]));
  it('card that just turned unread sweeps', () => {
    expect(glowStarts(u({ 'c:a': false, 'c:b': false }), u({ 'c:a': true, 'c:b': false }))).toEqual(['c:a']);
  });
  it('card that stays unread does not sweep again', () => {
    expect(glowStarts(u({ 'c:a': true }), u({ 'c:a': true }))).toEqual([]);
  });
  it('new card that arrives unread sweeps', () => {
    expect(glowStarts(u({ 'c:a': false }), u({ 'c:a': false, 'c:n': true }))).toEqual(['c:n']);
  });
  it('first render (nothing before) never sweeps', () => {
    expect(glowStarts(new Map(), u({ 'c:a': true }))).toEqual([]);
  });
  it('only cards sweep', () => {
    expect(glowStarts(u({ 'c:a': false }), u({ 'c:a': false, 'd:x': true }))).toEqual([]);
  });
});

describe('sweepDuration', () => {
  it('passes a valid value through', () => expect(sweepDuration(400)).toBe(400));
  it('0 turns the sweep off', () => expect(sweepDuration(0)).toBe(0));
  it('clamps to 0..3000', () => { expect(sweepDuration(-5)).toBe(0); expect(sweepDuration(9999)).toBe(3000); });
  it('falls back to 400 for a non-number', () => { expect(sweepDuration('x')).toBe(400); expect(sweepDuration(NaN)).toBe(400); });
});

describe('sparkleStyle', () => {
  it('passes every style through', () => {
    for (const v of ['off', 'glitter', 'ping', 'levelUp']) expect(sparkleStyle(v)).toBe(v);
  });
  it('falls back to ping for anything else', () => {
    expect(sparkleStyle('sparkles')).toBe('ping');
    expect(sparkleStyle(true)).toBe('ping');
    expect(sparkleStyle(undefined)).toBe('ping');
  });
});

describe('sparkles', () => {
  it('the band is over the left edge at a quarter and the right edge at three quarters of the sweep', () => {
    expect(bandAt(0, 400)).toBe(100);
    expect(bandAt(1, 400)).toBe(300);
  });
  it('stars light up left to right with the band', () => {
    const xs = STARS.map(s => s.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });
  it('stars and motes stay inside the card', () => {
    for (const p of [...STARS, ...MOTES]) { expect(p.x).toBeGreaterThan(0); expect(p.x).toBeLessThan(1); expect(p.y).toBeGreaterThan(0); expect(p.y).toBeLessThan(1); }
  });
  it('the layout is fixed', () => {
    expect(STARS).toHaveLength(11); expect(MOTES).toHaveLength(16); expect(BURST).toHaveLength(10);
  });
  it('off holds the list exactly as long as the sweep', () => expect(sparkleEnd('off', 400)).toBe(400));
  it('the effect lasts until its last element has ended', () => {
    const styles: SparkleStyle[] = ['glitter', 'ping', 'levelUp'];
    for (const st of styles) {
      for (const ms of [50, 400, 3000]) {
        const end = sparkleEnd(st, ms);
        expect(end).toBeGreaterThanOrEqual(ms);
        for (const s of STARS) expect(end).toBeGreaterThanOrEqual(bandAt(s.x, ms) + s.life);
        for (const m of MOTES) expect(end).toBeGreaterThanOrEqual(bandAt(m.x, ms) + m.lag + m.life);
        if (st !== 'glitter') {
          expect(end).toBeGreaterThanOrEqual(bandAt(1, ms) + SPARKLE.flashMs);
          expect(end).toBeGreaterThanOrEqual(bandAt(1, ms) + SPARKLE.ringGapMs + SPARKLE.ringMs + SPARKLE.ringStepMs);
        }
        if (st === 'levelUp') for (const b of BURST) expect(end).toBeGreaterThanOrEqual(bandAt(1, ms) + b.life);
      }
    }
  });
  it('stars linger after the band, even for a short sweep', () => {
    for (const s of STARS) expect(s.life).toBeGreaterThanOrEqual(650);
  });
});
