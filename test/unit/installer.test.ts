import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureScriptCurrent, install, uninstall } from '../../src/hook/installer';
import { hookStatus } from '../../src/hook/settingsMerge';
import { hookScriptPath, panelDir, settingsPath } from '../../src/paths';

let home: string;
let script: string;
const prevHome = process.env.CLAUDE_SESSIONS_HOME;
const opts = () => ({ nodePath: '/usr/bin/node', extensionScript: script });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-installer-'));
  process.env.CLAUDE_SESSIONS_HOME = home;
  script = path.join(home, 'bundled-hook.js');
  fs.writeFileSync(script, '// hook v1\n');
});
afterEach(() => {
  if (prevHome === undefined) { delete process.env.CLAUDE_SESSIONS_HOME; } else { process.env.CLAUDE_SESSIONS_HOME = prevHome; }
  fs.rmSync(home, { recursive: true, force: true });
});

const write = (obj: unknown) => fs.writeFileSync(settingsPath(), JSON.stringify(obj, null, 2) + '\n');
const readJson = () => JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));

describe('installer', () => {
  it('installs into a missing settings file and copies the script 0600', async () => {
    const r = await install(opts());
    expect(r).toEqual({ ok: true });
    expect(hookStatus(readJson())).toBe('installed');
    expect(fs.readFileSync(hookScriptPath(), 'utf8')).toBe('// hook v1\n');
    expect(fs.statSync(hookScriptPath()).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(panelDir(), 'install.lock'))).toBe(false);
  });

  it('refuses non-strict json and leaves bytes unchanged', async () => {
    const raw = '{\n  // comment\n  "model": "x"\n}\n';
    fs.writeFileSync(settingsPath(), raw);
    const r = await install(opts());
    expect(r).toMatchObject({ ok: false, reason: 'notStrictJson' });
    expect(fs.readFileSync(settingsPath(), 'utf8')).toBe(raw);
    expect(fs.readdirSync(home).filter(f => f.includes('.bak-'))).toEqual([]);
    expect(fs.existsSync(path.join(panelDir(), 'install.lock'))).toBe(false);
  });

  it('writes backup with the original bytes', async () => {
    write({ model: 'x' });
    const before = fs.readFileSync(settingsPath(), 'utf8');
    const r = await install(opts());
    expect(r.ok).toBe(true);
    const backup = (r as { backup?: string }).backup!;
    expect(path.basename(backup)).toMatch(/^settings\.json\.bak-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d/);
    expect(fs.readFileSync(backup, 'utf8')).toBe(before);
  });

  it('re-reads before write', async () => {
    write({ model: 'x' });
    const r = await install(opts(), {
      readFile: async p => {
        // simulates a concurrent writer between lock acquisition and read
        fs.writeFileSync(p, JSON.stringify({ model: 'x', theme: 'dark' }, null, 2) + '\n');
        return fs.readFileSync(p, 'utf8');
      },
    });
    expect(r.ok).toBe(true);
    expect(readJson().theme).toBe('dark');
  });

  it('returns locked when the lock dir is fresh, and takes over a stale one', async () => {
    fs.mkdirSync(panelDir(), { recursive: true });
    const lock = path.join(panelDir(), 'install.lock');
    fs.mkdirSync(lock);
    expect(await install(opts())).toEqual({ ok: false, reason: 'locked' });
    expect(fs.existsSync(settingsPath())).toBe(false);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);
    expect((await install(opts())).ok).toBe(true);
  });

  it('uninstall leaves settings byte-identical to before install (2-space)', async () => {
    for (const obj of [{ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'u' }] }] } }, { model: 'x' }]) {
      write(obj);
      const before = fs.readFileSync(settingsPath(), 'utf8');
      expect((await install(opts())).ok).toBe(true);
      expect((await install(opts())).ok).toBe(true); // re-install must not change the recorded flag
      expect((await uninstall()).ok).toBe(true);
      expect(fs.readFileSync(settingsPath(), 'utf8')).toBe(before);
    }
  });

  it('preserves tab indentation and a missing trailing newline', async () => {
    const before = JSON.stringify({ model: 'x' }, null, '\t');
    fs.writeFileSync(settingsPath(), before);
    await install(opts());
    expect(fs.readFileSync(settingsPath(), 'utf8')).toMatch(/^\{\n\t"model"/);
    await uninstall();
    expect(fs.readFileSync(settingsPath(), 'utf8')).toBe(before);
  });

  it('ensureScriptCurrent copies when missing or different, not when identical', async () => {
    expect(await ensureScriptCurrent(script)).toBe(true);
    expect(await ensureScriptCurrent(script)).toBe(false);
    fs.writeFileSync(script, '// hook v2\n');
    expect(await ensureScriptCurrent(script)).toBe(true);
    expect(fs.readFileSync(hookScriptPath(), 'utf8')).toBe('// hook v2\n');
  });

  it('keeps a symlinked settings.json a symlink and edits the real file', async () => {
    const real = path.join(home, 'dotfiles', 'settings.json');
    fs.mkdirSync(path.dirname(real));
    fs.writeFileSync(real, JSON.stringify({ model: 'x' }, null, 2) + '\n');
    fs.symlinkSync(real, settingsPath());
    const before = fs.readFileSync(real, 'utf8');
    expect((await install(opts())).ok).toBe(true);
    expect(fs.lstatSync(settingsPath()).isSymbolicLink()).toBe(true);
    expect(hookStatus(JSON.parse(fs.readFileSync(real, 'utf8')))).toBe('installed');
    expect((await uninstall()).ok).toBe(true);
    expect(fs.lstatSync(settingsPath()).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, 'utf8')).toBe(before);
  });

  it('stale lock takeover leaves no stale dirs and concurrent takeovers stay consistent', async () => {
    fs.mkdirSync(panelDir(), { recursive: true });
    const lock = path.join(panelDir(), 'install.lock');
    fs.mkdirSync(lock);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);
    const results = await Promise.all([install(opts()), install(opts())]);
    expect(results.some(r => r.ok)).toBe(true);
    for (const r of results) { if (!r.ok) { expect(r.reason).toBe('locked'); } }
    expect(hookStatus(readJson())).toBe('installed');
    expect(fs.readdirSync(panelDir()).filter(f => f.startsWith('install.lock'))).toEqual([]);
  });

  it('uninstall is a no-op (no backup, no write) when none of our entries exist', async () => {
    write({ model: 'x' });
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    expect(await uninstall()).toEqual({ ok: true });
    expect(fs.readFileSync(settingsPath(), 'utf8')).toBe(raw);
    expect(fs.readdirSync(home).filter(f => f.includes('.bak-'))).toEqual([]);
  });

  it('does not write install.json when the settings write is refused', async () => {
    fs.writeFileSync(settingsPath(), '{ nope');
    await install(opts());
    expect(fs.existsSync(path.join(panelDir(), 'install.json'))).toBe(false);
  });
});
