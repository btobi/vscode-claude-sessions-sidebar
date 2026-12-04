import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { latestThrottle } from '../../src/util/throttle';

describe('latestThrottle', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('runs the first call immediately', () => {
    const fn = vi.fn();
    const t = latestThrottle(fn, 250);
    t.call(1);
    expect(fn).toHaveBeenCalledWith(1);
  });

  it('coalesces a burst into one trailing call with the latest value', () => {
    const fn = vi.fn();
    const t = latestThrottle(fn, 250);
    t.call(1); t.call(2); t.call(3); t.call(4);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(4);
  });

  it('never exceeds 4 calls per second under a steady stream', () => {
    const fn = vi.fn();
    const t = latestThrottle(fn, 250);
    for (let i = 0; i < 100; i++) { t.call(i); vi.advanceTimersByTime(10); } // 1 s of calls
    vi.advanceTimersByTime(250);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(5);
    expect(fn).toHaveBeenLastCalledWith(99);
  });

  it('runs immediately again once the interval has passed', () => {
    const fn = vi.fn();
    const t = latestThrottle(fn, 250);
    t.call(1);
    vi.advanceTimersByTime(300);
    t.call(2);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('dispose cancels the pending trailing call', () => {
    const fn = vi.fn();
    const t = latestThrottle(fn, 250);
    t.call(1); t.call(2);
    t.dispose();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
