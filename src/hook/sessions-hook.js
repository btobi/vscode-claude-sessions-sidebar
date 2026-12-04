'use strict';
// Claude Sessions hook: appends one sanitized JSON line per hook event.
// Never prints, never throws, always exits 0. Mirrors EventLine in src/types.ts.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT_VERSION = 2;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEARTBEAT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Claude Code's Stop.background_tasks lists every in-flight task in the session registry,
// including internal housekeeping, which we skip by type. Monitors are always counted: an
// artifact comment watch and a real Monitor-tool task (local script, until-loop) are both
// type 'monitor' without an MCP server and no payload field reliably tells them apart, and a
// false "working" is safer than a false "idle" while background work runs.
const INTERNAL_TASK_TYPES = new Set(['dream', 'auto-mode scan', 'memory import', 'memory save']);
function isUserBackgroundTask(t) {
  if (!t || typeof t !== 'object') return true;
  if (INTERNAL_TASK_TYPES.has(t.type)) return false;
  return true;
}

function toEventLine(input, env, now, ppid) {
  const i = input || {};
  const line = {
    v: 1,
    ts: now,
    e: i.hook_event_name,
    sid: i.session_id,
    ppid,
    tp: i.transcript_path,
    cwd: i.cwd,
    projectDir: env.CLAUDE_PROJECT_DIR,
    effort: i.effort && i.effort.level,
    agentId: i.agent_id,
    agentType: i.agent_type,
    source: i.source,
    model: typeof i.model === 'string' ? i.model : i.model && i.model.id,
    title: i.session_title,
    contextTokens: i.context_tokens,
    tool: i.tool_name,
    ntype: i.notification_type,
    reason: i.reason,
    agentTp: i.agent_transcript_path,
    bg: Array.isArray(i.background_tasks) ? i.background_tasks.filter(isUserBackgroundTask).length : undefined,
  };
  for (const k of Object.keys(line)) if (line[k] === undefined) delete line[k];
  return line;
}

function readStdin() {
  const chunks = [];
  const buf = Buffer.alloc(65536);
  for (;;) {
    let n;
    try {
      n = fs.readSync(0, buf, 0, buf.length, null);
    } catch (err) {
      if (err && err.code === 'EAGAIN') continue;
      if (err && err.code === 'EOF') break;
      break;
    }
    if (n <= 0) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function main() {
  try {
    const home = process.env.CLAUDE_SESSIONS_HOME || path.join(os.homedir(), '.claude');
    const panelDir = path.join(home, 'sessions-panel');
    // Always drain stdin first so the parent never blocks on a full pipe.
    const raw = readStdin();
    if (fs.existsSync(path.join(panelDir, 'disabled'))) return;
    try {
      const st = fs.statSync(path.join(panelDir, 'heartbeat'));
      if (Date.now() - st.mtimeMs > HEARTBEAT_MAX_AGE_MS) return;
    } catch (_) { /* no heartbeat: fresh install, keep writing */ }
    const input = JSON.parse(raw);
    if (!input || typeof input.session_id !== 'string' || !UUID_RE.test(input.session_id)) return;
    if (typeof input.hook_event_name !== 'string') return;
    const line = toEventLine(input, process.env, performance.timeOrigin + performance.now(), process.ppid);
    const eventsDir = path.join(panelDir, 'events');
    fs.mkdirSync(eventsDir, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(eventsDir, input.session_id + '.jsonl'), JSON.stringify(line) + '\n', { mode: 0o600 });
  } catch (_) { /* never fail the host */ }
}

if (require.main === module) {
  setTimeout(() => process.exit(0), 3000).unref();
  main();
  process.exitCode = 0;
}

module.exports = { SCRIPT_VERSION, toEventLine };
