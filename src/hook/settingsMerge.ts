import { HOOK_EVENTS } from '../types';

export const MARKER = 'sessions-panel/sessions-hook.js';

type Json = any;

export function hookEntry(nodePath: string, scriptPath: string): object {
  return { type: 'command', command: nodePath, args: [scriptPath], async: true, timeout: 5 };
}

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** True when a hook entry's command or any args element contains MARKER (path separators normalised). */
export function isOurs(h: Json): boolean {
  if (!isObj(h)) { return false; }
  const norm = (s: unknown): boolean => typeof s === 'string' && s.replace(/\\/g, '/').includes(MARKER);
  return norm(h.command) || (Array.isArray(h.args) && h.args.some(norm));
}

function groupHooks(g: Json): Json[] | undefined {
  return isObj(g) && Array.isArray(g.hooks) ? g.hooks : undefined;
}

/** Pure. Ensures every HOOK_EVENTS name has exactly one marked entry; other content is untouched. */
export function addHooks(settings: Json, entry: object): Json {
  const out = clone(settings);
  if (out.hooks !== undefined && !isObj(out.hooks)) { throw new Error('settings.hooks is not an object'); }
  const hooks = (out.hooks ??= {});
  for (const ev of HOOK_EVENTS) {
    if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) { throw new Error(`settings.hooks.${ev} is not an array`); }
    const groups: Json[] = (hooks[ev] ??= []);
    let placed = false;
    for (const g of groups) {
      const hs = groupHooks(g);
      if (!hs) { continue; }
      for (let i = 0; i < hs.length; i++) {
        if (!isOurs(hs[i])) { continue; }
        if (!placed) { hs[i] = clone(entry); placed = true; } else { hs.splice(i--, 1); }
      }
    }
    // drop groups emptied by duplicate removal
    hooks[ev] = groups.filter(g => { const hs = groupHooks(g); return !(hs && hs.length === 0); });
    if (!placed) { hooks[ev].push({ hooks: [clone(entry)] }); }
  }
  return out;
}

/** Pure. Removes only our entries; prunes emptied groups/events, and `hooks` itself only if we created it. */
export function removeHooks(settings: Json, hadHooksKey: boolean): Json {
  const out = clone(settings);
  if (!isObj(out.hooks)) { return out; }
  const hooks = out.hooks;
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) { continue; }
    let touched = false;
    const kept: Json[] = [];
    for (const g of hooks[ev]) {
      const hs = groupHooks(g);
      if (!hs) { kept.push(g); continue; }
      const rest = hs.filter(h => !isOurs(h));
      if (rest.length === hs.length) { kept.push(g); continue; }
      touched = true;
      if (rest.length > 0) { g.hooks = rest; kept.push(g); }
    }
    if (!touched) { continue; }
    if (kept.length > 0) { hooks[ev] = kept; } else { delete hooks[ev]; }
  }
  if (!hadHooksKey && Object.keys(hooks).length === 0) { delete out.hooks; }
  return out;
}

export function hookStatus(settings: Json): 'installed' | 'outdated' | 'missing' | 'blocked' {
  if (settings?.disableAllHooks === true || settings?.allowManagedHooksOnly === true) { return 'blocked'; }
  const hooks = settings?.hooks;
  let present = 0;
  for (const ev of HOOK_EVENTS) {
    const groups = isObj(hooks) && Array.isArray(hooks[ev]) ? hooks[ev] : [];
    if (groups.some((g: Json) => groupHooks(g)?.some(isOurs))) { present++; }
  }
  if (present === HOOK_EVENTS.length) { return 'installed'; }
  return present === 0 ? 'missing' : 'outdated';
}
