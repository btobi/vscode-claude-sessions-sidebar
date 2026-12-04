import * as fs from 'node:fs';
import * as path from 'node:path';
import { DEFAULT_SETTINGS, type EventLine } from '../types';
import type { Disposable } from '../util/emitter';

const DAY_MS = 86_400_000;
const sid = (fileName: string): string => fileName.slice(0, -'.jsonl'.length);

export interface EventWatcherOptions {
  retentionDays?: number;
  /** Poll interval of the fallback scan (default 2000 ms). */
  pollMs?: number;
  /** Injectable for tests; defaults to fs.watch on the directory. `filename` null/undefined = unknown. */
  watch?: (dir: string, onChange: (filename?: string | null) => void) => { close(): void };
  onError?: (err: unknown) => void;
}

interface FileState { offset: number; partial: Buffer; ino: number }

function parseLine(text: string): EventLine | undefined {
  if (!text.trim()) return undefined;
  try {
    const o = JSON.parse(text);
    if (typeof o !== 'object' || o === null || Array.isArray(o)) return undefined;
    if (o.v !== 1 || typeof o.ts !== 'number' || typeof o.e !== 'string' || typeof o.sid !== 'string') return undefined;
    return o as EventLine;
  } catch {
    return undefined;
  }
}

const defaultWatch = (dir: string, onChange: (filename?: string | null) => void): { close(): void } =>
  fs.watch(dir, (_event, filename) => onChange(filename === null ? null : String(filename)));

/**
 * `reset` = the file was truncated or replaced (rotation): the receiver must drop everything it holds
 * for `sid` before applying `lines` (which may be empty).
 */
export type OnLines = (sid: string, lines: EventLine[], reset?: boolean) => void;

/**
 * Tails every `<sid>.jsonl` in `dir`: reads files within retention on start, then follows appends
 * via fs.watch plus a polling fallback. Emits only complete lines, each exactly once.
 */
export class EventWatcher implements Disposable {
  private files = new Map<string, FileState>();
  private watcher: { close(): void } | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private queue: Promise<void> = Promise.resolve();
  private scheduled = false;
  private pendingFull = false;
  private pendingNames = new Set<string>();
  private disposed = false;

  constructor(
    private readonly dir: string,
    private readonly onLines: OnLines,
    private readonly opts: EventWatcherOptions = {},
  ) {}

  async start(): Promise<void> {
    await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 }).catch(err => this.opts.onError?.(err));
    await this.requestScan();
    if (this.disposed) return;
    try {
      this.watcher = (this.opts.watch ?? defaultWatch)(this.dir, filename => {
        if (!filename) void this.requestScan();
        else if (filename.endsWith('.jsonl') && !filename.includes('/') && !filename.includes('\\')) void this.requestScan(filename);
      });
    } catch (err) {
      this.opts.onError?.(err); // poll fallback still covers us
    }
    this.timer = setInterval(() => { void this.requestScan(); }, this.opts.pollMs ?? 2000);
  }

  /** Resolves once every scan requested so far has finished. */
  flush(): Promise<void> { return this.queue; }

  dispose(): void {
    this.disposed = true;
    this.watcher?.close();
    this.watcher = undefined;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * Serialised. Without `name` a full directory scan, with `name` just that file. A burst of
   * requests while one is queued collapses into it (a full scan subsumes single-file reads).
   */
  private requestScan(name?: string): Promise<void> {
    if (name === undefined) this.pendingFull = true; else this.pendingNames.add(name);
    if (this.scheduled) return this.queue;
    this.scheduled = true;
    this.queue = this.queue.then(() => {
      this.scheduled = false;
      const full = this.pendingFull;
      const names = [...this.pendingNames];
      this.pendingFull = false;
      this.pendingNames.clear();
      return full ? this.scan() : this.scanNames(names);
    }).catch(err => this.opts.onError?.(err));
    return this.queue;
  }

  private cutoff(): number {
    return Date.now() - (this.opts.retentionDays ?? DEFAULT_SETTINGS.retentionDays) * DAY_MS;
  }

  private async scanNames(names: string[]): Promise<void> {
    const cutoff = this.cutoff();
    for (const name of names) {
      if (this.disposed) return;
      try {
        await this.readFile(name, cutoff);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') this.files.delete(name);
        else this.opts.onError?.(err);
      }
    }
  }

  private async scan(): Promise<void> {
    if (this.disposed) return;
    let names: string[];
    try {
      names = (await fs.promises.readdir(this.dir)).filter(n => n.endsWith('.jsonl'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.opts.onError?.(err);
      return;
    }
    const present = new Set(names);
    for (const name of this.files.keys()) if (!present.has(name)) this.files.delete(name);
    const cutoff = this.cutoff();
    for (const name of names) {
      if (this.disposed) return;
      try {
        await this.readFile(name, cutoff);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.opts.onError?.(err);
      }
    }
  }

  private async readFile(name: string, cutoff: number): Promise<void> {
    const file = path.join(this.dir, name);
    const st = await fs.promises.stat(file);
    let state = this.files.get(name);
    if (!state) {
      if (st.mtimeMs < cutoff) return;
      state = { offset: 0, partial: Buffer.alloc(0), ino: st.ino };
      this.files.set(name, state);
    } else if (st.size < state.offset || st.ino !== state.ino) {
      // truncated or replaced (rotation): start over and let the receiver drop what it holds
      state.offset = 0;
      state.partial = Buffer.alloc(0);
      state.ino = st.ino;
      if (!this.disposed) this.onLines(sid(name), [], true);
    }
    if (st.size === state.offset) return;

    const fh = await fs.promises.open(file, 'r');
    let chunk: Buffer;
    try {
      const len = st.size - state.offset;
      chunk = Buffer.alloc(len);
      const { bytesRead } = await fh.read(chunk, 0, len, state.offset);
      chunk = chunk.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
    state.offset += chunk.length;
    const buf = state.partial.length ? Buffer.concat([state.partial, chunk]) : chunk;
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) { state.partial = Buffer.from(buf); return; }
    state.partial = Buffer.from(buf.subarray(lastNl + 1));
    const lines: EventLine[] = [];
    for (const text of buf.subarray(0, lastNl).toString('utf8').split('\n')) {
      const l = parseLine(text);
      if (l) lines.push(l);
    }
    if (lines.length && !this.disposed) this.onLines(sid(name), lines);
  }
}
