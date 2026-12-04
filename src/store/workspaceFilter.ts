import * as fs from 'fs';
import * as path from 'path';
import type { SessionState } from '../types';

export function normalizePath(p: string, platform: NodeJS.Platform = process.platform): string {
  const pp = platform === 'win32' ? path.win32 : path.posix;
  let r = pp.resolve(p);
  try { r = fs.realpathSync.native(r); } catch { /* path may not exist; keep resolved form */ }
  if (platform === 'win32') r = r.replace(/\\/g, '/');
  if (r.length > 1 && r.endsWith('/') && !/^[a-zA-Z]:\/$/.test(r)) r = r.slice(0, -1);
  if (platform === 'win32' || platform === 'darwin') r = r.toLowerCase();
  return r;
}

export function belongsToWorkspace(
  s: Pick<SessionState, 'projectDir' | 'cwd'>, folders: string[], platform: NodeJS.Platform = process.platform,
): boolean {
  const dir = s.projectDir ?? s.cwd;
  if (!dir) return false;
  const x = normalizePath(dir, platform);
  return folders.some(folder => {
    const f = normalizePath(folder, platform);
    return x === f || x.startsWith(f.endsWith('/') ? f : f + '/');
  });
}
