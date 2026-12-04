import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { disabledFlagPath, eventsDir, hookScriptPath } from './paths';
import { readSettings, recordedNodePath } from './health';
import { isOurs } from './hook/settingsMerge';
import { HOOK_EVENTS } from './types';

export interface DoctorCheck { name: string; ok: boolean; detail: string }
export interface DoctorReport { checks: DoctorCheck[]; ok: boolean }

export interface DoctorDeps {
  settings?: () => any | undefined;
  exists?: (p: string) => boolean;
  /** Runs `cmd args` and returns stdout; rejects on failure. */
  exec?: (cmd: string, args: string[]) => string | Promise<string>;
  readFile?: (p: string) => string;
  /** Throws when the dir is missing or not writable. */
  accessWritable?: (p: string) => void;
  /** Newest event file mtime in ms, undefined when none. Throws when the dir is unreadable. */
  newestEventMtime?: (dir: string) => number | undefined;
  /** Path of the hook script shipped inside the extension (dist/sessions-hook.js). */
  bundledScript?: string;
  now?: () => number;
}

const versionOf = (src: string): number | undefined => {
  const m = /SCRIPT_VERSION\s*=\s*(\d+)/.exec(src);
  return m ? Number(m[1]) : undefined;
};

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const hasOurEntry = (settings: any, ev: string): boolean => {
  const groups = settings?.hooks?.[ev];
  return Array.isArray(groups) && groups.some((g: any) => Array.isArray(g?.hooks) && g.hooks.some(isOurs));
};

function defaultNewest(dir: string): number | undefined {
  let newest: number | undefined;
  for (const f of fs.readdirSync(dir)) {
    try {
      const t = fs.statSync(path.join(dir, f)).mtimeMs;
      if (newest === undefined || t > newest) newest = t;
    } catch { /* vanished */ }
  }
  return newest;
}

const fmtAge = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}min`;
  return `${Math.round(s / 3600)}h`;
};

export async function runDoctor(deps: DoctorDeps = {}): Promise<DoctorReport> {
  const settings = (deps.settings ?? readSettings)();
  const exists = deps.exists ?? fs.existsSync;
  const exec = deps.exec ?? (async (cmd, args) => (await promisify(execFile)(cmd, args, { encoding: 'utf8', timeout: 3000 })).stdout);
  const read = deps.readFile ?? ((p: string) => fs.readFileSync(p, 'utf8'));
  const access = deps.accessWritable ?? ((p: string) => fs.accessSync(p, fs.constants.W_OK));
  const newest = deps.newestEventMtime ?? defaultNewest;
  const now = (deps.now ?? Date.now)();
  const checks: DoctorCheck[] = [];
  const add = (name: string, ok: boolean, detail: string): void => { checks.push({ name, ok, detail }); };

  // 1. node path recorded in our entries exists and runs
  const node = settings === undefined ? undefined : recordedNodePath(settings);
  if (!node) add('Node path', false, settings === undefined ? 'settings.json unreadable or not strict JSON' : 'no node path recorded in our hook entries');
  else if (!exists(node)) add('Node path', false, `${node} does not exist`);
  else {
    try { add('Node path', true, `${node} (${(await exec(node, ['--version'])).trim()})`); }
    catch (e) { add('Node path', false, `${node} --version failed: ${msg(e)}`); }
  }

  // 2. installed script version equals bundled
  try {
    const installed = versionOf(read(hookScriptPath()));
    const bundled = deps.bundledScript ? versionOf(read(deps.bundledScript)) : undefined;
    if (installed === undefined) add('Hook script version', false, 'installed script has no SCRIPT_VERSION');
    else if (bundled === undefined) add('Hook script version', false, 'bundled script version unknown');
    else add('Hook script version', installed === bundled, installed === bundled ? `v${installed}` : `installed v${installed}, bundled v${bundled}`);
  } catch (e) {
    add('Hook script version', false, `cannot read script: ${msg(e)}`);
  }

  // 3. all events have our entry
  const missing = HOOK_EVENTS.filter(ev => !hasOurEntry(settings, ev));
  add('Hook entries', missing.length === 0, missing.length === 0 ? `all ${HOOK_EVENTS.length} events present` : `missing: ${missing.join(', ')}`);

  // 4. policy flags
  const flags = ['disableAllHooks', 'allowManagedHooksOnly'].filter(k => settings?.[k] === true);
  add('Policy flags', flags.length === 0, flags.length === 0 ? 'disableAllHooks / allowManagedHooksOnly not set' : `set: ${flags.join(', ')}`);

  // 5. events dir writable (never created here)
  const dir = eventsDir();
  try { access(dir); add('Events directory', true, `${dir} is writable`); }
  catch (e) { add('Events directory', false, `${dir} missing or not writable: ${msg(e)}`); }

  // 6. newest event age
  try {
    const t = newest(dir);
    add('Last event', t !== undefined, t === undefined ? 'no event files yet' : `${fmtAge(now - t)} ago`);
  } catch (e) {
    add('Last event', false, `cannot read events: ${msg(e)}`);
  }

  // 7. kill switch
  const flag = disabledFlagPath();
  const off = exists(flag);
  add('Kill switch', !off, off ? `${flag} exists, hooks are disabled` : 'not set');

  return { checks, ok: checks.every(c => c.ok) };
}

export function renderDoctorMarkdown(report: DoctorReport): string {
  const lines = ['# Claude Sessions: Doctor', '', report.ok ? 'All checks passed.' : 'Some checks need attention.', '',
    '| Check | Result | Detail |', '| --- | --- | --- |'];
  for (const c of report.checks) lines.push(`| ${c.name} | ${c.ok ? 'OK' : 'FAIL'} | ${c.detail.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')} |`);
  return lines.join('\n') + '\n';
}
