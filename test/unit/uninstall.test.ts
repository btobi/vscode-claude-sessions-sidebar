import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runUninstall } from '../../src/uninstall';
import { addHooks, hookEntry } from '../../src/hook/settingsMerge';
import { disabledFlagPath, heartbeatPath, hookScriptPath, panelDir, settingsPath } from '../../src/paths';

let home: string;
const prev = process.env.CLAUDE_SESSIONS_HOME;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-uninstall-'));
  process.env.CLAUDE_SESSIONS_HOME = home;
});
afterEach(() => {
  if (prev === undefined) delete process.env.CLAUDE_SESSIONS_HOME; else process.env.CLAUDE_SESSIONS_HOME = prev;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('uninstall script', () => {
  it('uninstall script removes only marked entries in temp home', async () => {
    const other = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }, model: 'x' };
    fs.mkdirSync(panelDir(), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(addHooks(other, hookEntry('/usr/bin/node', hookScriptPath()))));
    fs.writeFileSync(heartbeatPath(), '1');
    await runUninstall();
    expect(JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))).toEqual(other);
    expect(fs.existsSync(heartbeatPath())).toBe(false);
  });

  it('successful removal does not write the disabled flag', async () => {
    fs.mkdirSync(panelDir(), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(addHooks({}, hookEntry('/usr/bin/node', hookScriptPath()))));
    await runUninstall();
    expect(fs.existsSync(disabledFlagPath())).toBe(false);
  });

  it('when removal fails (broken settings): never throws, writes the disabled flag, keeps the heartbeat', async () => {
    fs.mkdirSync(panelDir(), { recursive: true });
    fs.writeFileSync(settingsPath(), '{ not json');
    fs.writeFileSync(heartbeatPath(), '1');
    await expect(runUninstall()).resolves.toBeUndefined();
    expect(fs.readFileSync(settingsPath(), 'utf8')).toBe('{ not json');
    expect(fs.existsSync(disabledFlagPath())).toBe(true);
    expect(fs.existsSync(heartbeatPath())).toBe(true);
  });

  it('when uninstall throws: writes the disabled flag (creating the panel dir)', async () => {
    vi.resetModules();
    vi.doMock('../../src/hook/installer', () => ({ uninstall: async () => { throw new Error('boom'); } }));
    try {
      const { runUninstall: run } = await import('../../src/uninstall');
      await expect(run()).resolves.toBeUndefined();
      expect(fs.existsSync(disabledFlagPath())).toBe(true);
    } finally {
      vi.doUnmock('../../src/hook/installer');
      vi.resetModules();
    }
  });
});
