import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderDoctorMarkdown, runDoctor, type DoctorDeps } from '../../src/doctor';
import { addHooks, hookEntry } from '../../src/hook/settingsMerge';

let home: string;
const prev = process.env.CLAUDE_SESSIONS_HOME;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-doctor-'));
  process.env.CLAUDE_SESSIONS_HOME = home;
});
afterEach(() => {
  if (prev === undefined) delete process.env.CLAUDE_SESSIONS_HOME; else process.env.CLAUDE_SESSIONS_HOME = prev;
  fs.rmSync(home, { recursive: true, force: true });
});

const good = (): DoctorDeps => ({
  settings: () => addHooks({}, hookEntry('/n/node', '/h/.claude/sessions-panel/sessions-hook.js')),
  exists: p => !p.endsWith('disabled'),
  exec: () => 'v20.1.0\n',
  readFile: () => 'const SCRIPT_VERSION = 1;',
  bundledScript: '/b/sessions-hook.js',
  accessWritable: () => undefined,
  newestEventMtime: () => 1_000_000 - 30_000,
  now: () => 1_000_000,
});
const by = (r: Awaited<ReturnType<typeof runDoctor>>, n: string) => r.checks.find(c => c.name === n)!;

describe('doctor', () => {
  it('passes when everything is healthy', async () => {
    const r = await runDoctor(good());
    expect(r.checks).toHaveLength(7);
    expect(r.ok).toBe(true);
    expect(by(r, 'Last event').detail).toBe('30s ago');
    expect(renderDoctorMarkdown(r)).toContain('| Node path | OK |');
  });

  it('flags each failure', async () => {
    const r = await runDoctor({
      ...good(),
      settings: () => ({ disableAllHooks: true, hooks: { Stop: [{ hooks: [hookEntry('/n/node', '/h/sessions-panel/sessions-hook.js')] }] } }),
      exists: () => true,
      exec: () => { throw new Error('boom'); },
      readFile: p => (p.startsWith('/b') ? 'SCRIPT_VERSION = 2' : 'SCRIPT_VERSION = 1'),
      accessWritable: () => { throw new Error('ENOENT'); },
      newestEventMtime: () => undefined,
    });
    expect(r.ok).toBe(false);
    for (const n of ['Node path', 'Hook script version', 'Hook entries', 'Policy flags', 'Events directory', 'Last event', 'Kill switch']) {
      expect(by(r, n).ok, n).toBe(false);
    }
    expect(by(r, 'Hook script version').detail).toContain('installed v1, bundled v2');
    expect(by(r, 'Hook entries').detail).toContain('SessionStart');
  });

  it('reports a missing node binary and never creates the events dir', async () => {
    const r = await runDoctor({ ...good(), exists: p => p !== '/n/node' && !p.endsWith('disabled') });
    expect(by(r, 'Node path').detail).toContain('does not exist');
    const real = await runDoctor({ ...good(), accessWritable: undefined, newestEventMtime: undefined });
    expect(by(real, 'Events directory').ok).toBe(false);
    expect(fs.existsSync(path.join(home, 'sessions-panel'))).toBe(false);
  });
});
