import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { claudeHome, eventsDir, panelDir } from './paths';
import { belongsToWorkspace } from './store/workspaceFilter';

/** Claude Code stores a folder's transcripts under ~/.claude/projects/<slug>, slug = path with non-alphanumerics as '-'. */
export function projectSlug(folder: string): string {
  return folder.replace(/[^A-Za-z0-9-]/g, '-');
}

/** Newest mtime (ms) of `*.jsonl` files directly inside `dirs`; undefined when none exist. */
export async function newestJsonlMtime(dirs: string[]): Promise<number | undefined> {
  let newest: number | undefined;
  for (const dir of dirs) {
    let names: string[];
    try { names = await fs.readdir(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      try {
        const m = (await fs.stat(path.join(dir, n))).mtimeMs;
        if (newest === undefined || m > newest) newest = m;
      } catch { /* file vanished */ }
    }
  }
  return newest;
}

const RECENT_EVENT_MS = 10 * 60_000;

async function lastLine(file: string): Promise<string | undefined> {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const len = Math.min(size, 16384);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n').filter(l => l.trim());
    return lines[lines.length - 1];
  } finally { await fh.close(); }
}

/** Newest mtime of this workspace's event files: known session ids, plus recent files whose last line lies in a folder. */
export async function workspaceEventMtime(folders: string[], sessionIds: string[], now: number): Promise<number | undefined> {
  const dir = eventsDir();
  const mtimes = new Map<string, number>();
  const known = new Set(sessionIds.map(id => `${id}.jsonl`));
  let names: string[] = [];
  try { names = await fs.readdir(dir); } catch { /* no events dir */ }
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue;
    try { mtimes.set(n, (await fs.stat(path.join(dir, n))).mtimeMs); } catch { /* vanished */ }
  }
  let newest: number | undefined;
  for (const [n, m] of mtimes) {
    let mine = known.has(n);
    if (!mine && now - m <= RECENT_EVENT_MS) {
      try {
        const line = await lastLine(path.join(dir, n));
        const ev = line ? JSON.parse(line) : undefined;
        mine = !!ev && belongsToWorkspace({ projectDir: ev.projectDir, cwd: ev.cwd }, folders);
      } catch { /* unreadable line: not ours */ }
    }
    if (mine && (newest === undefined || m > newest)) newest = m;
  }
  return newest;
}

async function installedAt(): Promise<number | undefined> {
  try { return (await fs.stat(path.join(panelDir(), 'install.json'))).mtimeMs; } catch { return undefined; }
}

/** Inputs for computeHealth's 'silent' rule: newest transcript of these folders vs newest event of this workspace. */
export async function silenceInputs(folders: string[], sessionIds: string[] = [], now: number = Date.now()):
  Promise<{ newestTranscriptMtime?: number; lastEventTs?: number; installedAt?: number }> {
  const projects = folders.map(f => path.join(claudeHome(), 'projects', projectSlug(f)));
  return {
    newestTranscriptMtime: await newestJsonlMtime(projects),
    lastEventTs: await workspaceEventMtime(folders, sessionIds, now),
    installedAt: await installedAt(),
  };
}
