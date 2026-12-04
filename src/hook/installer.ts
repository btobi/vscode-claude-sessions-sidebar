import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hookScriptPath, panelDir, settingsPath } from '../paths';
import { addHooks, hookEntry, removeHooks } from './settingsMerge';

export type InstallResult =
  | { ok: true; backup?: string }
  | { ok: false; reason: 'locked' | 'notStrictJson' | 'io'; detail?: string };

export interface InstallerDeps {
  /** Read step after the lock is held; injectable for tests. Must throw ENOENT-style errors like fs. */
  readFile?: (p: string) => Promise<string>;
}

const STALE_LOCK_MS = 30_000;
const lockDir = (): string => path.join(panelDir(), 'install.lock');
const installMetaPath = (): string => path.join(panelDir(), 'install.json');

const isEnoent = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function acquireLock(): Promise<boolean> {
  await fs.mkdir(panelDir(), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fs.mkdir(lockDir(), { mode: 0o700 });
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') { throw e; }
      if (attempt === 1) { return false; }
      try {
        const st = await fs.stat(lockDir());
        if (Date.now() - st.mtimeMs <= STALE_LOCK_MS) { return false; }
      } catch (e2) {
        if (isEnoent(e2)) { continue; }
        throw e2;
      }
      // claim the stale lock atomically so two takeovers cannot both remove "the" lock
      const stale = `${lockDir()}.stale-${process.pid}-${Math.random().toString(36).slice(2)}`;
      try { await fs.rename(lockDir(), stale); } catch { return false; }
      const claimed = await fs.stat(stale);
      if (Date.now() - claimed.mtimeMs <= STALE_LOCK_MS) {
        // we grabbed a lock freshly created by someone else: put it back
        await fs.rename(stale, lockDir()).catch(() => undefined);
        return false;
      }
      await fs.rm(stale, { recursive: true, force: true });
    }
  }
  return false;
}

const releaseLock = (): Promise<void> => fs.rm(lockDir(), { recursive: true, force: true });

async function atomicWrite(target: string, data: string | Buffer, mode: number): Promise<void> {
  const tmp = `${target}.tmp-${process.pid}`;
  await fs.writeFile(tmp, data, { mode });
  await fs.chmod(tmp, mode);
  await fs.rename(tmp, target);
}

/** Copy the bundled hook script when missing or different. Returns true if it copied. */
export async function ensureScriptCurrent(extensionScript: string): Promise<boolean> {
  const src = await fs.readFile(extensionScript);
  try {
    const cur = await fs.readFile(hookScriptPath());
    if (cur.equals(src)) { return false; }
  } catch (e) {
    if (!isEnoent(e)) { throw e; }
  }
  await fs.mkdir(panelDir(), { recursive: true, mode: 0o700 });
  await atomicWrite(hookScriptPath(), src, 0o600);
  return true;
}

function detectFormat(raw: string): { indent: string; trailingNewline: boolean } {
  const m = /^([ \t]+)\S/m.exec(raw);
  return { indent: m ? m[1] : '  ', trailingNewline: raw.endsWith('\n') };
}

type Loaded =
  | { ok: true; settings: any; raw: string | null }
  | { ok: false; result: InstallResult };

async function loadSettings(deps: InstallerDeps): Promise<Loaded> {
  const read = deps.readFile ?? ((p: string) => fs.readFile(p, 'utf8'));
  let raw: string | null = null;
  try {
    raw = await read(settingsPath());
  } catch (e) {
    if (!isEnoent(e)) { return { ok: false, result: { ok: false, reason: 'io', detail: msg(e) } }; }
  }
  if (raw === null) { return { ok: true, settings: {}, raw }; }
  try {
    const settings = JSON.parse(raw);
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
      return { ok: false, result: { ok: false, reason: 'notStrictJson', detail: 'settings.json is not a JSON object' } };
    }
    return { ok: true, settings, raw };
  } catch (e) {
    return { ok: false, result: { ok: false, reason: 'notStrictJson', detail: msg(e) } };
  }
}

/** Follow a symlinked settings.json (dotfile managers) so the link survives the rename. */
async function writeTarget(): Promise<string> {
  try { return await fs.realpath(settingsPath()); } catch (e) {
    if (isEnoent(e)) { return settingsPath(); }
    throw e;
  }
}

async function backupAndWrite(raw: string | null, next: any): Promise<string | undefined> {
  let backup: string | undefined;
  let mode = 0o600;
  const target = await writeTarget();
  if (raw !== null) {
    backup = `${settingsPath()}.bak-${new Date().toISOString().replace(/:/g, '-')}`;
    await fs.writeFile(backup, raw, { mode: 0o600 });
    try { mode = (await fs.stat(target)).mode & 0o777; } catch { /* keep default */ }
  }
  const { indent, trailingNewline } = detectFormat(raw ?? '');
  await atomicWrite(target, JSON.stringify(next, null, indent) + (trailingNewline || raw === null ? '\n' : ''), mode);
  return backup;
}

async function readHadHooksKey(): Promise<boolean | undefined> {
  try {
    const meta = JSON.parse(await fs.readFile(installMetaPath(), 'utf8'));
    return typeof meta?.hadHooksKey === 'boolean' ? meta.hadHooksKey : undefined;
  } catch {
    return undefined;
  }
}

async function withLock(fn: () => Promise<InstallResult>): Promise<InstallResult> {
  try {
    if (!(await acquireLock())) { return { ok: false, reason: 'locked' }; }
  } catch (e) {
    return { ok: false, reason: 'io', detail: msg(e) };
  }
  try {
    return await fn();
  } catch (e) {
    return { ok: false, reason: 'io', detail: msg(e) };
  } finally {
    await releaseLock().catch(() => undefined);
  }
}

export function install(opts: { nodePath: string; extensionScript: string }, deps: InstallerDeps = {}): Promise<InstallResult> {
  return withLock(async () => {
    await ensureScriptCurrent(opts.extensionScript);
    const loaded = await loadSettings(deps);
    if (!loaded.ok) { return loaded.result; }
    const next = addHooks(loaded.settings, hookEntry(opts.nodePath, hookScriptPath()));
    // keep the first-recorded flag on re-install, otherwise our own earlier hooks key would look user-created
    const hadHooksKey = (await readHadHooksKey()) ?? Object.prototype.hasOwnProperty.call(loaded.settings, 'hooks');
    const backup = await backupAndWrite(loaded.raw, next);
    await atomicWrite(installMetaPath(), JSON.stringify({ hadHooksKey }) + '\n', 0o600);
    return backup ? { ok: true, backup } : { ok: true };
  });
}

export function uninstall(deps: InstallerDeps = {}): Promise<InstallResult> {
  return withLock(async () => {
    const loaded = await loadSettings(deps);
    if (!loaded.ok) { return loaded.result; }
    if (loaded.raw === null) { return { ok: true }; }
    // unknown provenance -> conservative: keep an emptied hooks key
    const hadHooksKey = (await readHadHooksKey()) ?? true;
    const next = removeHooks(loaded.settings, hadHooksKey);
    if (isDeepStrictEqual(next, loaded.settings)) { return { ok: true }; }
    const backup = await backupAndWrite(loaded.raw, next);
    await fs.rm(installMetaPath(), { force: true });
    return { ok: true, backup };
  });
}
