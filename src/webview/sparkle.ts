import { bandAt, BURST, MOTES, SPARKLE, STARS, type SparkleStyle } from './motion';

/** What `playSparkle` started: the animations to cancel and the elements to remove when the Animator cancels. */
export interface SparkleRun { anims: Animation[]; temp: HTMLElement[] }

function star(size: number, soft: boolean): HTMLElement {
  const el = document.createElement('span');
  el.className = soft ? 'star soft' : 'star';
  el.style.width = el.style.height = `${size}px`;
  el.append(document.createElement('i'));
  return el;
}

/**
 * The light sweep on a card that just turned unread, plus its sparkle (see `SparkleStyle`), starting `delay` ms from now.
 * Geometry and timing come from motion.ts; this only builds elements and Web Animations. Colours are tints of the card's `--g`.
 */
export function playSparkle(card: HTMLElement, style: SparkleStyle, sweepMs: number, delay: number): SparkleRun {
  const anims: Animation[] = [];
  const temp: HTMLElement[] = [];
  // All layout reads first, before this function adds anything to the card.
  const W = card.clientWidth, H = card.clientHeight;
  const g = getComputedStyle(card).getPropertyValue('--g').trim() || 'currentColor';
  const dot = card.querySelector<HTMLElement>('.st .dot');
  let ox = 18, oy = 16;
  if (dot) {
    const cr = card.getBoundingClientRect(), dr = dot.getBoundingClientRect();
    ox = dr.left - cr.left + dr.width / 2;
    oy = dr.top - cr.top + dr.height / 2;
  }
  const sw = document.createElement('div');
  sw.className = style === 'off' ? 'sweep' : 'sweep bright';
  sw.setAttribute('aria-hidden', 'true');
  card.append(sw);
  temp.push(sw);

  if (style === 'off') {
    anims.push(sw.animate([
      { backgroundPosition: '100% 0', opacity: 1 },
      { backgroundPosition: '50% 0', opacity: 1, offset: 0.5 },
      { backgroundPosition: '0% 0', opacity: 0 },
    ], { duration: sweepMs, delay, easing: 'ease-out', fill: 'both' }));
    return { anims, temp };
  }

  // Linear travel keeps the band in step with the stars (bandAt).
  anims.push(sw.animate([
    { backgroundPosition: '100% 0', opacity: 1 },
    { backgroundPosition: '25% 0', opacity: 1, offset: 0.75 },
    { backgroundPosition: '0% 0', opacity: 0 },
  ], { duration: sweepMs, delay, easing: 'linear', fill: 'both' }));

  const layer = document.createElement('div');
  layer.className = 'fx-layer';
  layer.setAttribute('aria-hidden', 'true');
  card.append(layer);
  temp.push(layer);

  for (const s of STARS) {
    const el = star(s.size, !s.big);
    layer.append(el);
    const px = s.x * W - s.size / 2, py = s.y * H - s.size / 2;
    const at = (lift: number, scale: number, rot: number): string => `translate(${px}px,${py - lift}px) scale(${scale}) rotate(${rot}deg)`;
    anims.push(el.animate([
      { transform: at(0, 0, s.rot - 45), opacity: 0 },
      { transform: at(s.drift * 0.2, 1.3, s.rot), opacity: 1, offset: 0.14 },
      { transform: at(s.drift * 0.45, 0.85, s.rot + 20), opacity: 0.9, offset: 0.32 },
      { transform: at(s.drift * 0.7, 1.05, s.rot + 35), opacity: 1, offset: 0.52 },
      { transform: at(s.drift, 0, s.rot + 80), opacity: 0 },
    ], { duration: s.life, delay: delay + Math.max(0, bandAt(s.x, sweepMs) - 30), easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' }));
  }

  for (const m of MOTES) {
    const el = document.createElement('span');
    el.className = 'mote';
    layer.append(el);
    const px = m.x * W, py = m.y * H;
    const at = (lift: number, scale: number): string => `translate(${px}px,${py - lift}px) scale(${scale})`;
    anims.push(el.animate([
      { transform: at(0, 0.4), opacity: 0 },
      { transform: at(m.rise * 0.3, 1), opacity: 1, offset: 0.2 },
      { transform: at(m.rise * 0.6, 0.6), opacity: 0.3, offset: 0.5 },
      { transform: at(m.rise * 0.8, 0.9), opacity: 0.9, offset: 0.7 },
      { transform: at(m.rise, 0.3), opacity: 0 },
    ], { duration: m.life, delay: delay + bandAt(m.x, sweepMs) + m.lag, easing: 'ease-out', fill: 'both' }));
  }

  if (style === 'glitter') return { anims, temp };

  // Reward beat as the band leaves the card: the status dot pulses and rings out, the border flashes once.
  const beat = delay + bandAt(1, sweepMs);
  if (dot) {
    anims.push(dot.animate([
      { transform: 'scale(1)', boxShadow: `0 0 0 0 ${g}` },
      { transform: 'scale(1.7)', boxShadow: `0 0 10px 2px ${g}`, offset: 0.35 },
      { transform: 'scale(1)', boxShadow: '0 0 0 0 transparent' },
    ], { duration: SPARKLE.pingMs, delay: beat, easing: 'cubic-bezier(.3,1.6,.5,1)' }));
  }
  for (let k = 0; k < 2; k++) {
    const ring = document.createElement('span');
    ring.className = 'ring';
    layer.append(ring);
    const at = (scale: number): string => `translate(${ox - 4}px,${oy - 4}px) scale(${scale})`;
    anims.push(ring.animate([
      { transform: at(1), opacity: 0.95, borderWidth: '1.5px' },
      { transform: at(k ? 5.5 : 3.6), opacity: 0, borderWidth: '0.5px' },
    ], { duration: SPARKLE.ringMs + k * SPARKLE.ringStepMs, delay: beat + k * SPARKLE.ringGapMs, easing: 'cubic-bezier(.1,.7,.3,1)', fill: 'both' }));
  }
  anims.push(card.animate([
    { boxShadow: '0 0 0 0 transparent' },
    { boxShadow: `0 0 0 1px color-mix(in srgb,${g} 80%,transparent),0 0 14px -2px color-mix(in srgb,${g} 55%,transparent)`, offset: 0.25 },
    { boxShadow: '0 0 0 0 transparent' },
  ], { duration: SPARKLE.flashMs, delay: Math.max(0, beat - 40), easing: 'ease-out' }));

  if (style === 'ping') return { anims, temp };

  // levelUp: stars flung out of the dot and a small bounce (added on top of any move transform).
  BURST.forEach((b, i) => {
    const el = star(b.size, i % 3 !== 0);
    layer.append(el);
    const tx = ox + Math.cos(b.angle) * b.dist, ty = oy + Math.sin(b.angle) * b.dist * 0.8, h = b.size / 2;
    anims.push(el.animate([
      { transform: `translate(${ox - h}px,${oy - h}px) scale(.2) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${ox + (tx - ox) * 0.6 - h}px,${oy + (ty - oy) * 0.6 - h}px) scale(1.2) rotate(60deg)`, opacity: 1, offset: 0.3 },
      { transform: `translate(${tx - h}px,${ty + 4 - h}px) scale(0) rotate(140deg)`, opacity: 0 },
    ], { duration: b.life, delay: beat, easing: 'cubic-bezier(.15,.8,.3,1)', fill: 'both' }));
  });
  anims.push(card.animate([
    { transform: 'scale(1)' }, { transform: 'scale(1.018)', offset: 0.35 }, { transform: 'scale(.996)', offset: 0.7 }, { transform: 'scale(1)' },
  ], { duration: SPARKLE.bounceMs, delay: Math.max(0, beat - 20), easing: 'ease-out', composite: 'add' }));
  return { anims, temp };
}
