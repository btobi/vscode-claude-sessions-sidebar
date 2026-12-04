import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { scanBackward } from '../../src/transcript/tailReader';

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tailreader-'));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(name: string, content: string): string {
  const f = path.join(dir, name);
  fs.writeFileSync(f, content);
  return f;
}
const lines = (...objs: unknown[]) => objs.map((o) => JSON.stringify(o)).join('\n') + '\n';

describe('scanBackward', () => {
  it('finds newest matching line', async () => {
    const f = write('newest.jsonl', lines({ t: 'u', n: 1 }, { t: 'x' }, { t: 'u', n: 2 }, { t: 'x' }));
    const r = await scanBackward(f, { usage: (o) => o.t === 'u' });
    expect(r.usage).toEqual({ t: 'u', n: 2 });
  });

  it('finds two different keys in one pass', async () => {
    const f = write('two.jsonl', lines({ t: 'a', n: 1 }, { t: 'b', n: 1 }, { t: 'a', n: 2 }, { t: 'c' }));
    for (const chunkSize of [7, 16, 65_536]) {
      const r = await scanBackward(f, { a: (o) => o.t === 'a', b: (o) => o.t === 'b' }, { chunkSize });
      expect(r.a.n).toBe(2);
      expect(r.b.n).toBe(1);
    }
  });

  it('finds the very first line of the file', async () => {
    const f = write('first.jsonl', lines({ t: 'first' }, { t: 'x' }));
    const r = await scanBackward(f, { k: (o) => o.t === 'first' }, { chunkSize: 5 });
    expect(r.k.t).toBe('first');
  });

  it('handles a single 300 KB line spanning chunks', async () => {
    const big = { t: 'big', pad: 'x'.repeat(300 * 1024) };
    const f = write('big.jsonl', lines({ t: 'old' }, big, { t: 'new' }));
    const r = await scanBackward(f, { big: (o) => o.t === 'big' });
    expect(r.big.pad.length).toBe(300 * 1024);
    const r2 = await scanBackward(f, { big: (o) => o.t === 'big' }, { chunkSize: 1000 });
    expect(r2.big.pad.length).toBe(300 * 1024);
  });

  it('ignores partial last line', async () => {
    const f = write('partial.jsonl', lines({ t: 'u', n: 1 }) + '{"t":"u","n":2}');
    const r = await scanBackward(f, { u: (o) => o.t === 'u' });
    expect(r.u.n).toBe(1);
    const r2 = await scanBackward(f, { u: (o) => o.t === 'u' }, { chunkSize: 4 });
    expect(r2.u.n).toBe(1);
  });

  it('respects maxBytes', async () => {
    const f = write('max.jsonl', lines({ t: 'target' }, { pad: 'y'.repeat(5000) }, { pad: 'z'.repeat(5000) }));
    const none = await scanBackward(f, { k: (o) => o.t === 'target' }, { chunkSize: 1024, maxBytes: 4096 });
    expect(none).toEqual({});
    const found = await scanBackward(f, { k: (o) => o.t === 'target' }, { chunkSize: 1024 });
    expect(found.k.t).toBe('target');
  });

  it('missing file returns {}', async () => {
    expect(await scanBackward(path.join(dir, 'nope.jsonl'), { a: () => true })).toEqual({});
  });

  it('hint: lines without any wanted hint are never parsed', async () => {
    const f = write('hint.jsonl', lines({ t: 'other', n: 1 }, { t: 'u', usage: 1 }, { t: 'other', n: 2 }, { t: 'other', n: 3 }));
    const pred = vi.fn((o: any) => o.t === 'u');
    const r = await scanBackward(f, { u: pred }, { hint: { u: '"usage"' } });
    expect(r.u.usage).toBe(1);
    expect(pred).toHaveBeenCalledTimes(1); // only the line containing "usage"
  });

  it('hint: a wanted key without a hint keeps every line a candidate', async () => {
    const f = write('hint2.jsonl', lines({ t: 'a' }, { t: 'b' }, { t: 'x' }));
    const r = await scanBackward(f, { a: (o) => o.t === 'a', b: (o) => o.t === 'b' }, { hint: { a: '"zzz"' } });
    expect(r.b).toEqual({ t: 'b' });
    expect(r.a).toBeUndefined(); // its line lacks the hint
  });

  it('optional keys do not keep the scan going once required keys are found', async () => {
    const f = write('optional.jsonl', lines({ t: 'c' }, { t: 'u' }, { t: 'x' }));
    const pred = vi.fn((o: any) => o.t === 'c');
    const r = await scanBackward(f, { u: (o) => o.t === 'u', c: pred }, { optional: ['c'] });
    expect(r.u).toEqual({ t: 'u' });
    expect(r.c).toBeUndefined();
    expect(pred).not.toHaveBeenCalledWith({ t: 'c' });
    const newer = write('optional2.jsonl', lines({ t: 'u' }, { t: 'c' }));
    expect(await scanBackward(newer, { u: (o) => o.t === 'u', c: (o) => o.t === 'c' }, { optional: ['c'] })).toEqual({ u: { t: 'u' }, c: { t: 'c' } });
  });

  it('all-optional keys are still searched', async () => {
    const f = write('allopt.jsonl', lines({ t: 'c' }, { t: 'x' }));
    expect((await scanBackward(f, { c: (o) => o.t === 'c' }, { optional: ['c'] })).c).toEqual({ t: 'c' });
  });

  it('a line spanning many chunks is reassembled exactly', async () => {
    const pad = Array.from({ length: 5000 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    const f = write('span.jsonl', lines({ t: 'x' }, { t: 'big', pad }, { t: 'y' }));
    for (const chunkSize of [1, 3, 64, 4096]) {
      const r = await scanBackward(f, { big: (o) => o.t === 'big', x: (o) => o.t === 'x' }, { chunkSize });
      expect(r.big.pad).toBe(pad);
      expect(r.x).toEqual({ t: 'x' });
    }
  });

  it('garbage lines skipped', async () => {
    const f = write('garbage.jsonl', '{"t":"u","n":1}\nnot json\n{broken\n\n');
    const r = await scanBackward(f, { u: (o) => o.t === 'u' });
    expect(r.u.n).toBe(1);
  });
});
