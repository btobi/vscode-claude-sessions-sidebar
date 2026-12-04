import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

/* Runs inside a real VS Code with CLAUDE_SESSIONS_HOME pointing at a temp dir (see .vscode-test.mjs). */
const home = process.env.CLAUDE_SESSIONS_HOME!;
const workspace = fs.realpathSync(process.env.CLAUDE_SESSIONS_TEST_WORKSPACE!);
const eventsDir = path.join(home, 'sessions-panel', 'events');
const SID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const OTHER = 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const line = (e: string, ts: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, ts, e, sid: SID, cwd: workspace, projectDir: workspace, ...extra }) + '\n';

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await new Promise(r => setTimeout(r, 50)); }
  assert.fail('condition not met in time');
}

suite('Claude Sessions (integration)', () => {
  let api: any;

  suiteSetup(async () => {
    fs.mkdirSync(eventsDir, { recursive: true, mode: 0o700 });
    const now = Date.now();
    fs.writeFileSync(path.join(eventsDir, `${SID}.jsonl`), line('SessionStart', now - 3000) + line('UserPromptSubmit', now - 2000) + line('Stop', now - 1000));
    fs.writeFileSync(path.join(eventsDir, `${OTHER}.jsonl`),
      JSON.stringify({ v: 1, ts: now, e: 'SessionStart', sid: OTHER, cwd: '/somewhere/else', projectDir: '/somewhere/else' }) + '\n');
    const ext = vscode.extensions.getExtension('tobiasbodor.claude-sessions');
    assert.ok(ext, 'extension present');
    api = await ext!.activate();
  });

  test('activates and loads sessions of this workspace only', () => {
    const ids = api.store.all().map((s: any) => s.sessionId);
    assert.deepStrictEqual(ids, [SID]);
    assert.strictEqual(api.store.get(SID).status, 'yourturn');
  });

  test('an appended event changes status within 1 s', async () => {
    const t0 = Date.now();
    fs.appendFileSync(path.join(eventsDir, `${SID}.jsonl`), line('UserPromptSubmit', t0));
    await waitFor(() => api.store.get(SID)?.status === 'working', 1500);
    assert.ok(Date.now() - t0 < 1500);
  });

  test('the sessions view and commands are registered', async () => {
    const cmds = await vscode.commands.getCommands(true);
    for (const c of ['claudeSessions.next', 'claudeSessions.nextWaiting', 'claudeSessions.markActiveDone',
      'claudeSessions.installHooks', 'claudeSessions.removeHooks', 'claudeSessions.doctor', 'claudeSessions.focus']) {
      assert.ok(cmds.includes(c), `command ${c}`);
    }
    await vscode.commands.executeCommand('claudeSessions.focus');
  });

  test('install writes 12 hook entries and remove restores the original bytes', async () => {
    const settings = path.join(home, 'settings.json');
    const original = JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo user' }] }] } }, null, 2) + '\n';
    fs.writeFileSync(settings, original);
    await vscode.commands.executeCommand('claudeSessions.installHooks');
    const installed = JSON.parse(fs.readFileSync(settings, 'utf8'));
    assert.strictEqual(Object.keys(installed.hooks).length, 12);
    assert.ok(JSON.stringify(installed.hooks.Stop).includes('echo user'), 'user hook kept');
    await vscode.commands.executeCommand('claudeSessions.removeHooks');
    assert.strictEqual(fs.readFileSync(settings, 'utf8'), original);
  });
});
