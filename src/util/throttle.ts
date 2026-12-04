/**
 * Leading + trailing throttle that keeps only the latest argument:
 * at most one call per `intervalMs`, and the last value of a burst is never lost.
 */
export function latestThrottle<T>(fn: (v: T) => void, intervalMs: number): { call(v: T): void; dispose(): void } {
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { v: T } | undefined;

  const run = (v: T) => { last = Date.now(); fn(v); };

  return {
    call(v: T) {
      pending = { v };
      if (timer) return;
      const wait = last + intervalMs - Date.now();
      if (wait <= 0) { pending = undefined; run(v); return; }
      timer = setTimeout(() => {
        timer = undefined;
        const p = pending; pending = undefined;
        if (p) run(p.v);
      }, wait);
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = undefined; pending = undefined;
    },
  };
}
