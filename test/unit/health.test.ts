import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { computeHealth, currentHealth, effectiveHookStatus, healthTick, onDidChangeHealth, recordedNodePath, refreshHealth, setSilent, toHealth } from '../../src/health';
import { addHooks, hookEntry } from '../../src/hook/settingsMerge';
import { resolveNodePath } from '../../src/hook/nodePath';

const installed = (node: string) => addHooks({}, hookEntry(node, '/home/user/.claude/sessions-panel/sessions-hook.js'));

describe('health mapping', () => {
  it('maps hook status to health', () => {
    expect(toHealth('missing')).toBe('noHooks');
    expect(toHealth('outdated')).toBe('noHooks');
    expect(toHealth('blocked')).toBe('blocked');
    expect(toHealth('installed')).toBe('ok');
  });

  it('reads the recorded node path from a marked entry', () => {
    expect(recordedNodePath(installed('/opt/node/bin/node'))).toBe('/opt/node/bin/node');
    expect(recordedNodePath({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'other' }] }] } })).toBeUndefined();
    expect(recordedNodePath({})).toBeUndefined();
  });

  it('treats a vanished node binary as outdated', () => {
    expect(effectiveHookStatus(installed('/gone/node'), () => false)).toBe('outdated');
    expect(effectiveHookStatus(installed('/here/node'), () => true)).toBe('installed');
    expect(effectiveHookStatus({}, () => true)).toBe('missing');
  });
});

describe('refreshHealth', () => {
  let home: string;
  const prev = process.env.CLAUDE_SESSIONS_HOME;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-health-'));
    process.env.CLAUDE_SESSIONS_HOME = home;
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.CLAUDE_SESSIONS_HOME; else process.env.CLAUDE_SESSIONS_HOME = prev;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('updates currentHealth and fires on change only', () => {
    const seen: string[] = [];
    const sub = onDidChangeHealth(h => seen.push(h));
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(installed(process.execPath)));
    expect(refreshHealth()).toEqual({ status: 'installed', health: 'ok' });
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    expect(refreshHealth().health).toBe('blocked');
    expect(refreshHealth().health).toBe('blocked');
    fs.rmSync(path.join(home, 'settings.json'));
    expect(refreshHealth()).toEqual({ status: 'missing', health: 'noHooks' });
    expect(currentHealth()).toBe('noHooks');
    sub.dispose();
    expect(seen.slice(-2)).toEqual(['blocked', 'noHooks']);
  });

  it('healthTick re-reads settings each tick, so external removal or blocking shows up', async () => {
    const T = 10_000_000;
    const quiet = async () => ({});
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(installed(process.execPath)));
    expect(await healthTick(quiet, () => T)).toBe('ok');
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    expect(await healthTick(quiet, () => T)).toBe('blocked');
    fs.writeFileSync(path.join(home, 'settings.json'), '{}');
    expect(await healthTick(quiet, () => T)).toBe('noHooks');
  });

  it('healthTick reports silent only while hooks are installed, and does not read silence inputs otherwise', async () => {
    const T = 10_000_000;
    const silentInputs = vi.fn(async () => ({ newestTranscriptMtime: T - 60_000, installedAt: T - 3_600_000 }));
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(installed(process.execPath)));
    expect(await healthTick(silentInputs, () => T)).toBe('silent');
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    silentInputs.mockClear();
    expect(await healthTick(silentInputs, () => T)).toBe('blocked');
    expect(silentInputs).not.toHaveBeenCalled();
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(installed(process.execPath)));
    expect(await healthTick(async () => ({}), () => T)).toBe('ok');
  });
});

describe('computeHealth / silent', () => {
  const base = { now: 1_000_000 };
  const T = 1_000_000; // now
  const ok = { hookStatus: 'installed' as const, now: T, installedAt: T - 3_600_000 };
  it('silent after 2 min gap (recent transcript, installed long ago)', () => {
    expect(computeHealth({ ...ok, newestTranscriptMtime: T - 60_000 })).toBe('silent');
    expect(computeHealth({ ...ok, newestTranscriptMtime: T - 60_000, lastEventTs: T - 60_000 - 120_001 })).toBe('silent');
  });
  it('ok when events keep up or nothing is recent', () => {
    expect(computeHealth({ ...ok, newestTranscriptMtime: T - 60_000, lastEventTs: T - 60_000 - 120_000 })).toBe('ok');
    expect(computeHealth(ok)).toBe('ok');
  });
  it('old transcript right after install is ok', () => {
    expect(computeHealth({ ...ok, installedAt: T - 30_000, newestTranscriptMtime: T - 40_000 })).toBe('ok');
    expect(computeHealth({ ...ok, installedAt: T - 100_000, newestTranscriptMtime: T - 10_000 })).toBe('ok');
  });
  it('transcript older than 10 min is ok', () => {
    expect(computeHealth({ ...ok, newestTranscriptMtime: T - 20 * 60_000 })).toBe('ok');
  });
  it('blocked wins', () => {
    expect(computeHealth({ ...base, hookStatus: 'blocked', newestTranscriptMtime: 500_000, lastEventTs: 0 })).toBe('blocked');
    expect(computeHealth({ ...base, hookStatus: 'missing', newestTranscriptMtime: 500_000, lastEventTs: 0 })).toBe('noHooks');
  });
  it('setSilent only shows when otherwise ok, and fires on change', () => {
    const prev = process.env.CLAUDE_SESSIONS_HOME;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-silent-'));
    process.env.CLAUDE_SESSIONS_HOME = home;
    try {
      fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(installed(process.execPath)));
      refreshHealth();
      const seen: string[] = [];
      const sub = onDidChangeHealth(h => seen.push(h));
      setSilent(true);
      expect(currentHealth()).toBe('silent');
      setSilent(true);
      expect(refreshHealth().health).toBe('silent');
      fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ disableAllHooks: true }));
      expect(refreshHealth().health).toBe('blocked');
      setSilent(false);
      fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(installed(process.execPath)));
      expect(refreshHealth().health).toBe('ok');
      sub.dispose();
      expect(seen).toEqual(['silent', 'blocked', 'ok']);
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_SESSIONS_HOME; else process.env.CLAUDE_SESSIONS_HOME = prev;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('resolveNodePath', () => {
  const real = (p: string) => `/real${p}`;
  it('uses the first line of which/where, realpath-ed', () => {
    const calls: string[] = [];
    const exec = (cmd: string) => { calls.push(cmd); return '/usr/bin/node\r\n/other/node\n'; };
    expect(resolveNodePath(undefined, { platform: 'win32', exec, realpath: real })).toBe('/real/usr/bin/node');
    expect(resolveNodePath(undefined, { platform: 'darwin', exec, realpath: real })).toBe('/real/usr/bin/node');
    expect(calls).toEqual(['where', 'which']);
  });
  it('asks a version-manager shim (realpath is not node, e.g. mise) for its real execPath', () => {
    const exec = (cmd: string, args: string[]) =>
      cmd === 'which' ? '/Users/x/.local/share/mise/shims/node\n' : (args[0] === '-p' ? '/Users/x/.mise/installs/node/22/bin/node\n' : '');
    const realMise = (p: string) => (p.endsWith('/shims/node') ? '/opt/homebrew/bin/mise' : p);
    expect(resolveNodePath(undefined, { platform: 'darwin', exec, realpath: realMise })).toBe('/Users/x/.mise/installs/node/22/bin/node');
  });
  it('does not spawn a shim probe for nodejs / node22 / node-22 basenames', () => {
    for (const name of ['nodejs', 'node22', 'node-22', 'node22.exe']) {
      const calls: string[] = [];
      const exec = (cmd: string) => { calls.push(cmd); return `/usr/bin/${name}\n`; };
      expect(resolveNodePath(undefined, { platform: 'linux', exec, realpath: (p) => p })).toBe(`/usr/bin/${name}`);
      expect(calls).toEqual(['which']);
    }
  });
  it('keeps the resolved path when the shim probe throws (e.g. Windows .cmd shim)', () => {
    const exec = (cmd: string) => { if (cmd === 'where') return 'C:\\nvm\\node.cmd\r\n'; throw new Error('EINVAL'); };
    expect(resolveNodePath('/rec/node', { platform: 'win32', exec, realpath: (p) => p, exists: () => true })).toBe('C:\\nvm\\node.cmd');
  });
  it('does not keep a foreign manager binary when the shim probe throws', () => {
    const exec = (cmd: string) => { if (cmd === 'which') return '/s/node\n'; throw new Error('x'); };
    expect(resolveNodePath('/rec/node', { exec, realpath: () => '/opt/bin/mise', exists: () => true })).toBe('/rec/node');
  });
  it('falls back to the recorded path, then gives up', () => {
    const exec = () => { throw new Error('not found'); };
    expect(resolveNodePath('/rec/node', { exec, realpath: real, exists: () => true })).toBe('/rec/node');
    expect(resolveNodePath('/rec/node', { exec, realpath: real, exists: () => false })).toBeUndefined();
    expect(resolveNodePath(undefined, { exec, realpath: real })).toBeUndefined();
  });
});
