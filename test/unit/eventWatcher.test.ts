import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EventWatcher } from '../../src/store/eventWatcher';
import type { EventLine } from '../../src/types';

const line = (sid: string, ts: number, e: EventLine['e'] = 'UserPromptSubmit'): string =>
  JSON.stringify({ v: 1, ts, e, sid }) + '\n';

describe('EventWatcher', () => {
  let dir: string;
  let got: Array<[string, EventLine[]]>;
  let resets: string[];
  let watchCb: ((filename?: string | null) => void) | undefined;
  let watcher: EventWatcher | undefined;
  const make = (retentionDays = 14): EventWatcher =>
    new EventWatcher(dir, (sid, lines, reset) => { if (reset) resets.push(sid); if (lines.length) got.push([sid, lines]); }, {
      retentionDays, pollMs: 60_000,
      watch: (_d, cb) => { watchCb = cb; return { close: () => { watchCb = undefined; } }; },
    });
  const flat = (): number[] => got.flatMap(([, ls]) => ls.map(l => l.ts));
  const poke = async (filename?: string | null): Promise<void> => { watchCb?.(filename); await watcher!.flush(); };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-watch-'));
    got = [];
    resets = [];
  });
  afterEach(() => {
    watcher?.dispose();
    watcher = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('emits appended lines once', async () => {
    const f = path.join(dir, 'abc.jsonl');
    fs.writeFileSync(f, line('abc', 1) + line('abc', 2));
    watcher = make();
    await watcher.start();
    expect(got).toEqual([['abc', [expect.objectContaining({ ts: 1 }), expect.objectContaining({ ts: 2 })]]]);
    fs.appendFileSync(f, line('abc', 3));
    await poke();
    await poke();
    expect(flat()).toEqual([1, 2, 3]);
    expect(got[1][0]).toBe('abc');
  });

  it('buffers partial line until newline', async () => {
    const f = path.join(dir, 's1.jsonl');
    const full = line('s1', 7);
    fs.writeFileSync(f, line('s1', 6) + full.slice(0, 10));
    watcher = make();
    await watcher.start();
    expect(flat()).toEqual([6]);
    await poke();
    expect(flat()).toEqual([6]);
    fs.appendFileSync(f, full.slice(10));
    await poke();
    expect(flat()).toEqual([6, 7]);
  });

  it('picks up files created after start', async () => {
    watcher = make();
    await watcher.start();
    fs.writeFileSync(path.join(dir, 'late.jsonl'), line('late', 9));
    await poke();
    expect(got).toEqual([['late', [expect.objectContaining({ ts: 9 })]]]);
  });

  it('scans only the named file when fs.watch reports a filename', async () => {
    const a = path.join(dir, 'a.jsonl');
    const b = path.join(dir, 'b.jsonl');
    fs.writeFileSync(a, line('a', 1));
    fs.writeFileSync(b, line('b', 1));
    watcher = make();
    await watcher.start();
    got = [];
    fs.appendFileSync(a, line('a', 2));
    fs.appendFileSync(b, line('b', 2));
    await poke('a.jsonl');
    expect(got.map(([sid]) => sid)).toEqual(['a']);
    await poke('unrelated.txt');
    expect(got.map(([sid]) => sid)).toEqual(['a']);
    await poke(null);
    expect(got.map(([sid]) => sid)).toEqual(['a', 'b']);
  });

  it('resets on truncation', async () => {
    const f = path.join(dir, 't.jsonl');
    fs.writeFileSync(f, line('t', 1) + line('t', 2));
    watcher = make();
    await watcher.start();
    fs.truncateSync(f, 0);
    fs.appendFileSync(f, line('t', 9));
    await poke('t.jsonl');
    expect(resets).toEqual(['t']);
    expect(flat()).toEqual([1, 2, 9]);
  });

  it('resets when the file is replaced (inode change)', async () => {
    const f = path.join(dir, 'r.jsonl');
    fs.writeFileSync(f, line('r', 1));
    watcher = make();
    await watcher.start();
    const tmp = path.join(dir, 'r.tmp');
    fs.writeFileSync(tmp, line('r', 5) + line('r', 6)); // larger than before, so only the inode tells
    fs.renameSync(tmp, f);
    await poke('r.jsonl');
    expect(resets).toEqual(['r']);
    expect(flat()).toEqual([1, 5, 6]);
  });

  it('skips files older than retention', async () => {
    const old = path.join(dir, 'old.jsonl');
    fs.writeFileSync(old, line('old', 1));
    const past = new Date(Date.now() - 20 * 86_400_000);
    fs.utimesSync(old, past, past);
    fs.writeFileSync(path.join(dir, 'new.jsonl'), line('new', 2));
    fs.writeFileSync(path.join(dir, 'ignore.txt'), line('x', 3));
    watcher = make(14);
    await watcher.start();
    expect(got.map(([sid]) => sid)).toEqual(['new']);
  });

  it('skips garbage lines', async () => {
    fs.writeFileSync(path.join(dir, 'g.jsonl'),
      'not json\n' + line('g', 1) + '{"v":2,"ts":2,"e":"Stop","sid":"g"}\n' + '[1,2]\n'
      + '{"v":1,"e":"Stop","sid":"g"}\n' + '\n' + line('g', 5));
    watcher = make();
    await watcher.start();
    expect(flat()).toEqual([1, 5]);
  });
});
