import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const script = path.resolve(__dirname, '../../src/hook/sessions-hook.js');
const SID = '123e4567-e89b-12d3-a456-426614174000';

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-test-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const run = (payload: unknown, raw?: string) =>
  spawnSync(process.execPath, [script], {
    input: raw ?? JSON.stringify(payload),
    env: { ...process.env, CLAUDE_SESSIONS_HOME: tmp },
    maxBuffer: 64 * 1024 * 1024,
  });
const panel = () => path.join(tmp, 'sessions-panel');
const eventFile = (sid = SID) => path.join(panel(), 'events', `${sid}.jsonl`);
const lines = (sid = SID) => fs.readFileSync(eventFile(sid), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('sessions-hook', () => {
  it('writes one v1 line per event', () => {
    const r = run({ hook_event_name: 'SessionStart', session_id: SID, source: 'startup' });
    expect(r.status).toBe(0);
    const l = lines();
    expect(l).toHaveLength(1);
    expect(l[0].v).toBe(1);
    expect(l[0].e).toBe('SessionStart');
    expect(l[0].sid).toBe(SID);
    expect(typeof l[0].ts).toBe('number');
  });

  it('never stores tool_input or prompt', () => {
    run({ hook_event_name: 'PermissionRequest', session_id: SID, tool_name: 'Bash', tool_input: { command: 'curl -H "Authorization: Bearer SECRET"' } });
    run({ hook_event_name: 'UserPromptSubmit', session_id: SID, prompt: 'SECRET' });
    expect(fs.readFileSync(eventFile(), 'utf8')).not.toContain('SECRET');
    expect(lines()[0].tool).toBe('Bash');
  });

  it('rejects non-uuid session ids', () => {
    const r = run({ hook_event_name: 'SessionStart', session_id: '../../evil' });
    expect(r.status).toBe(0);
    expect(fs.existsSync(path.join(panel(), 'events'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'evil.jsonl'))).toBe(false);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('drains large stdin', () => {
    const r = run({ hook_event_name: 'PostToolUse', session_id: SID, tool_name: 'Read', tool_response: 'x'.repeat(5 * 1024 * 1024) });
    expect(r.status).toBe(0);
    const l = lines();
    expect(l).toHaveLength(1);
    expect(l[0]).not.toHaveProperty('tool_response');
  });

  it('kill switch', () => {
    fs.mkdirSync(panel(), { recursive: true });
    fs.writeFileSync(path.join(panel(), 'disabled'), '');
    const r = run({ hook_event_name: 'SessionStart', session_id: SID });
    expect(r.status).toBe(0);
    expect(fs.existsSync(eventFile())).toBe(false);
  });

  it('stale heartbeat disables; missing heartbeat writes', () => {
    fs.mkdirSync(panel(), { recursive: true });
    const hb = path.join(panel(), 'heartbeat');
    fs.writeFileSync(hb, '');
    const old = new Date(Date.now() - 8 * 86400_000);
    fs.utimesSync(hb, old, old);
    expect(run({ hook_event_name: 'SessionStart', session_id: SID }).status).toBe(0);
    expect(fs.existsSync(eventFile())).toBe(false);
    fs.rmSync(hb);
    run({ hook_event_name: 'SessionStart', session_id: SID });
    expect(fs.existsSync(eventFile())).toBe(true);
  });

  it('fresh heartbeat writes', () => {
    fs.mkdirSync(panel(), { recursive: true });
    fs.writeFileSync(path.join(panel(), 'heartbeat'), '');
    run({ hook_event_name: 'SessionStart', session_id: SID });
    expect(fs.existsSync(eventFile())).toBe(true);
  });

  it('never writes stdout and exits 0 on garbage', () => {
    const r = run(null, 'not json');
    expect(r.status).toBe(0);
    expect(r.stdout.length).toBe(0);
    expect(r.stderr.length).toBe(0);
  });

  it('file and dir modes', () => {
    run({ hook_event_name: 'SessionStart', session_id: SID });
    expect(fs.statSync(path.join(panel(), 'events')).mode & 0o777).toBe(0o700);
    expect(fs.statSync(eventFile()).mode & 0o777).toBe(0o600);
  });

  it('maps fields and drops undefined', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toEventLine } = require(script);
    const l = toEventLine(
      { hook_event_name: 'Stop', session_id: SID, model: { id: 'opus' }, effort: { level: 'high' }, background_tasks: [1, 2], agent_id: 'a1' },
      { CLAUDE_PROJECT_DIR: '/p' }, 5, 42);
    expect(l).toEqual({ v: 1, ts: 5, e: 'Stop', sid: SID, ppid: 42, projectDir: '/p', effort: 'high', model: 'opus', bg: 2, agentId: 'a1' });
  });

  it('counts only user-started background tasks, not internal housekeeping; all monitors count', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toEventLine } = require(script);
    const bg = (tasks: unknown[]) => toEventLine({ hook_event_name: 'Stop', session_id: SID, background_tasks: tasks }, {}, 1, 1).bg;
    // server-less monitors (Monitor-tool tasks, indistinguishable from artifact watches) must count
    expect(bg([{ id: 'w', type: 'monitor', status: 'running', description: 'until-loop' }])).toBe(1);
    expect(bg([{ id: 'd', type: 'dream' }, { id: 'a', type: 'auto-mode scan' }, { id: 'm', type: 'memory import' }])).toBe(0);
    expect(bg([
      { id: 's', type: 'shell', command: 'npm test' },
      { id: 'g', type: 'subagent', agent_type: 'Explore' },
      { id: 'p', type: 'monitor', server: 'srv', tool: 't' },
      { id: 'w', type: 'monitor' },
    ])).toBe(4);
  });

  it('exports SCRIPT_VERSION', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SCRIPT_VERSION } = require(script);
    expect(Number.isInteger(SCRIPT_VERSION) && SCRIPT_VERSION > 0).toBe(true);
  });
});
