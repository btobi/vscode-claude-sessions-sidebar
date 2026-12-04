import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface NodePathDeps {
  platform?: NodeJS.Platform;
  exec?: (cmd: string, args: string[]) => string;
  realpath?: (p: string) => string;
  exists?: (p: string) => boolean;
}

/**
 * Node binary for the hook command: `which node` / `where node` (first line, realpath'd),
 * else the path recorded in an existing marked entry if it still exists, else undefined.
 */
export function resolveNodePath(recorded: string | undefined, deps: NodePathDeps = {}): string | undefined {
  const platform = deps.platform ?? process.platform;
  const exec = deps.exec ?? ((cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }));
  const realpath = deps.realpath ?? fs.realpathSync;
  const exists = deps.exists ?? fs.existsSync;
  try {
    const first = exec(platform === 'win32' ? 'where' : 'which', ['node']).split(/\r?\n/)[0]?.trim();
    if (first) {
      const resolved = realpath(first);
      const base = path.basename(resolved);
      // Real node binaries: node, node.exe, nodejs (Debian), node22, node-22, node22.1.exe.
      if (/^node(js)?([-._]?v?\d+(\.\d+)*)?(\.exe)?$/i.test(base)) return resolved;
      // Anything else may be a version-manager shim (mise, asdf, volta): realpath collapses to the
      // manager binary, which would run the hook script as a task. Ask it for the real node instead.
      let real: string | undefined;
      try { real = exec(first, ['-p', 'process.execPath']).split(/\r?\n/)[0]?.trim(); } catch { /* shim not runnable */ }
      if (real) return real;
      // Shim probe failed (e.g. Windows .cmd shim without a shell). Keep the resolved path when it
      // still looks like a node launcher (node* name, or a .cmd/.bat wrapper the hook shell can run);
      // a foreign binary such as `mise` would misrun the hook, so that one falls through.
      if (/^node/i.test(base) || /\.(cmd|bat)$/i.test(base)) return resolved;
    }
  } catch { /* fall through */ }
  return recorded && exists(recorded) ? recorded : undefined;
}
