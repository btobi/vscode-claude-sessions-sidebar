import * as fs from 'node:fs';

const NL = 0x0a;

export interface ScanOptions {
  chunkSize?: number;
  maxBytes?: number;
  /**
   * Per key, a substring the raw line must contain for the key's predicate to possibly match.
   * Lines that contain none of the hints of the still-wanted keys are skipped without JSON.parse.
   * A wanted key without a hint makes every line a candidate.
   */
  hint?: Record<string, string>;
  /** Keys that are nice to have: the scan stops once every other key is found. */
  optional?: string[];
}

const concatOnce = (parts: Buffer[]): Buffer => (parts.length === 1 ? parts[0] : Buffer.concat(parts));

/**
 * Reads a JSONL file from EOF backwards and returns, per key, the newest parsed
 * line satisfying its predicate. A last line without trailing "\n" is ignored
 * (still being written). Never throws: missing file / I/O errors yield what was
 * found so far (usually {}); unparsable lines are skipped. A short read (file
 * truncated while scanning) ends the scan.
 */
export async function scanBackward(
  file: string,
  wants: Record<string, (o: any) => boolean>,
  opts: ScanOptions = {},
): Promise<Record<string, any>> {
  const result: Record<string, any> = {};
  const chunkSize = Math.max(1, opts.chunkSize ?? 65_536);
  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
  const pending = new Set(Object.keys(wants));
  const optional = new Set(opts.optional ?? []);
  const required = [...pending].filter(k => !optional.has(k));
  // With no required key at all, every key is searched for until found.
  const done = (): boolean => pending.size === 0 || (required.length > 0 && required.every(k => !pending.has(k)));
  const hints = new Map<string, Buffer>();
  for (const [k, h] of Object.entries(opts.hint ?? {})) if (k in wants && h) hints.set(k, Buffer.from(h, 'utf8'));
  let handle: fs.promises.FileHandle | undefined;

  const mayMatch = (line: Buffer): boolean => {
    for (const key of pending) {
      const h = hints.get(key);
      if (!h || line.includes(h)) return true;
    }
    return false;
  };

  const handleLine = (line: Buffer): void => {
    if (line.length === 0 || !mayMatch(line)) return;
    let obj: unknown;
    try {
      obj = JSON.parse(line.toString('utf8'));
    } catch {
      return;
    }
    for (const key of [...pending]) {
      try {
        if (wants[key](obj)) {
          result[key] = obj;
          pending.delete(key);
        }
      } catch {
        // a throwing predicate counts as no match
      }
    }
  };

  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    let pos = size;
    let scanned = 0;
    // Parts (in file order) of the line whose head lies further back in the file; concatenated once when complete.
    let carry: Buffer[] = [];
    // The file's final segment has no terminating "\n" until proven otherwise; drop it.
    let dropTail = true;

    while (pos > 0 && scanned < maxBytes && !done()) {
      const n = Math.min(chunkSize, pos, maxBytes - scanned);
      const chunk = Buffer.alloc(n);
      let got = 0;
      while (got < n) {
        const { bytesRead } = await handle.read(chunk, got, n - got, pos - n + got);
        if (bytesRead === 0) break;
        got += bytesRead;
      }
      if (got < n) break; // file shrank under us: stop, results so far stand
      pos -= n;
      scanned += n;

      const last = chunk.lastIndexOf(NL);
      if (last === -1) { carry.unshift(chunk); continue; }
      // chunk[last+1..] + carry is one line, terminated unless it is the file's unterminated tail.
      if (dropTail) dropTail = false;
      else handleLine(concatOnce([chunk.subarray(last + 1), ...carry]));
      let end = last;
      let idx = end > 0 ? chunk.lastIndexOf(NL, end - 1) : -1;
      while (idx !== -1 && !done()) {
        handleLine(chunk.subarray(idx + 1, end));
        end = idx;
        idx = end > 0 ? chunk.lastIndexOf(NL, end - 1) : -1;
      }
      carry = [chunk.subarray(0, end)];
    }

    // At file start the remaining carry is the complete first line.
    if (pos === 0 && !dropTail && !done()) handleLine(concatOnce(carry));
  } catch {
    // never throws
  } finally {
    await handle?.close().catch(() => undefined);
  }
  return result;
}
