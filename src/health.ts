import * as fs from 'node:fs';
import * as path from 'node:path';
import { panelDir, settingsPath } from './paths';
import { hookStatus, isOurs, MARKER } from './hook/settingsMerge';
import { Emitter } from './util/emitter';

export type Health = 'ok' | 'noHooks' | 'blocked' | 'silent';
export type HookState = ReturnType<typeof hookStatus>;

/** Same staleness rule as the installer's lock. */
const STALE_LOCK_MS = 30_000;

/** The `command` (node binary) of the first marked hook entry, if any. */
export function recordedNodePath(settings: any): string | undefined {
  const hooks = settings?.hooks;
  if (typeof hooks !== 'object' || hooks === null) return undefined;
  for (const groups of Object.values(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      for (const h of Array.isArray(g?.hooks) ? g.hooks : []) {
        if (isOurs(h) && typeof h.command === 'string' && !h.command.replace(/\\/g, '/').includes(MARKER)) return h.command;
      }
    }
  }
  return undefined;
}

/** hookStatus, downgraded to 'outdated' when our recorded absolute node path no longer exists. */
export function effectiveHookStatus(settings: any, exists: (p: string) => boolean = fs.existsSync): HookState {
  const st = hookStatus(settings);
  if (st !== 'installed') return st;
  const node = recordedNodePath(settings);
  return node && path.isAbsolute(node) && !exists(node) ? 'outdated' : st;
}

export function toHealth(st: HookState): Health {
  if (st === 'missing' || st === 'outdated') return 'noHooks';
  if (st === 'blocked') return 'blocked';
  return 'ok';
}

/** Parsed settings.json; `{}` when missing, undefined when unreadable or not strict JSON. */
export function readSettings(): any | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? {} : undefined;
  }
}

export function installLockFree(now = Date.now()): boolean {
  try {
    return now - fs.statSync(path.join(panelDir(), 'install.lock')).mtimeMs > STALE_LOCK_MS;
  } catch {
    return true;
  }
}

/** A transcript newer than the last event by more than this means hooks are not delivering. */
export const SILENT_GAP_MS = 120_000;

export const SILENT_RECENT_MS = 10 * 60_000;
export const SILENT_INSTALL_GRACE_MS = 120_000;

/**
 * Pure. blocked/noHooks come from the hook status. 'silent' only when a transcript changed within the last
 * 10 min, after install (plus grace), and more than 2 min after the newest event of this workspace.
 */
export function computeHealth(i: {
  hookStatus: HookState; newestTranscriptMtime?: number; lastEventTs?: number; installedAt?: number; now: number;
}): Health {
  const base = toHealth(i.hookStatus);
  if (base !== 'ok') return base;
  const t = i.newestTranscriptMtime;
  if (t === undefined) return 'ok';
  if (i.now - t > SILENT_RECENT_MS) return 'ok';
  if (t <= (i.installedAt ?? 0) + SILENT_INSTALL_GRACE_MS) return 'ok';
  return t - (i.lastEventTs ?? 0) > SILENT_GAP_MS ? 'silent' : 'ok';
}

let baseHealth: Health = 'ok';
let silent = false;
let health: Health = 'ok';
const emitter = new Emitter<Health>();

export const onDidChangeHealth = emitter.event;
export function currentHealth(): Health { return health; }

function apply(): Health {
  const next: Health = baseHealth === 'ok' && silent ? 'silent' : baseHealth;
  if (next !== health) { health = next; emitter.fire(next); }
  return next;
}

/** Marks hooks as installed-but-silent (decided by the caller via computeHealth); only affects an otherwise ok health. */
export function setSilent(value: boolean): void {
  silent = value;
  apply();
}

/**
 * One periodic health check: re-reads settings.json (so hooks removed or blocked outside VS Code are
 * noticed), then decides 'silent' from `silenceInputs` when the hooks look installed.
 */
export async function healthTick(
  silenceInputs: () => Promise<{ newestTranscriptMtime?: number; lastEventTs?: number; installedAt?: number }>,
  now: () => number = Date.now,
): Promise<Health> {
  const { status } = refreshHealth();
  if (status === 'unreadable' || toHealth(status) !== 'ok') { setSilent(false); return health; }
  setSilent(computeHealth({ hookStatus: status, ...(await silenceInputs()), now: now() }) === 'silent');
  return health;
}

/** Re-reads settings.json and updates `currentHealth()`. Unreadable settings count as 'noHooks'. */
export function refreshHealth(): { status: HookState | 'unreadable'; health: Health } {
  const settings = readSettings();
  const status = settings === undefined ? 'unreadable' : effectiveHookStatus(settings);
  baseHealth = status === 'unreadable' ? 'noHooks' : toHealth(status);
  return { status, health: apply() };
}
