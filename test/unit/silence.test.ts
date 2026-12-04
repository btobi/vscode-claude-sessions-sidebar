import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newestJsonlMtime, projectSlug, silenceInputs } from '../../src/silence';

describe('workspace-scoped event mtime', () => {
  let home: string;
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-sil2-')); process.env.CLAUDE_SESSIONS_HOME = home; fs.mkdirSync(path.join(home, 'sessions-panel', 'events'), { recursive: true }); });
  afterEach(() => { delete process.env.CLAUDE_SESSIONS_HOME; fs.rmSync(home, { recursive: true, force: true }); });
  const ev = (name: string, line: object, sec: number) => {
    const f = path.join(home, 'sessions-panel', 'events', name);
    fs.writeFileSync(f, JSON.stringify(line) + '\n'); fs.utimesSync(f, sec, sec);
  };

  it("other workspaces' recent events do not count; own recent ones do", async () => {
    const now = 1_000_000_000;
    ev('other.jsonl', { projectDir: '/elsewhere/x' }, now / 1000 - 5);
    ev('mine.jsonl', { cwd: '/w/repo/sub' }, now / 1000 - 60);
    ev('known.jsonl', { cwd: '/zzz' }, now / 1000 - 3600);
    expect((await silenceInputs(['/w/repo'], [], now)).lastEventTs).toBe(now - 60_000);
    expect((await silenceInputs(['/w/repo'], ['known'], now)).lastEventTs).toBe(now - 60_000);
    expect((await silenceInputs(['/nope'], ['known'], now)).lastEventTs).toBe(now - 3_600_000);
    expect((await silenceInputs(['/nope'], [], now)).lastEventTs).toBeUndefined();
  });

  it('installedAt comes from install.json mtime', async () => {
    expect((await silenceInputs([])).installedAt).toBeUndefined();
    const f = path.join(home, 'sessions-panel', 'install.json'); fs.writeFileSync(f, '{}'); fs.utimesSync(f, 500, 500);
    expect((await silenceInputs([])).installedAt).toBe(500_000);
  });
});

describe('projectSlug', () => {
  it('matches Claude Code project folder names', () => {
    expect(projectSlug('/Users/x/Developer/vscode-claude-status')).toBe('-Users-x-Developer-vscode-claude-status');
    expect(projectSlug('/a/b.c/d_e')).toBe('-a-b-c-d-e');
  });
});

describe('newest mtimes', () => {
  let home: string;
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-sil-')); process.env.CLAUDE_SESSIONS_HOME = home; });
  afterEach(() => { delete process.env.CLAUDE_SESSIONS_HOME; fs.rmSync(home, { recursive: true, force: true }); });

  it('returns undefined for missing dirs', async () => {
    expect(await newestJsonlMtime([path.join(home, 'nope')])).toBeUndefined();
  });

  it('finds transcript and event mtimes for a workspace folder', async () => {
    const proj = path.join(home, 'projects', projectSlug('/w/repo'));
    fs.mkdirSync(proj, { recursive: true });
    fs.mkdirSync(path.join(home, 'sessions-panel', 'events'), { recursive: true });
    const t = path.join(proj, 'a.jsonl'); fs.writeFileSync(t, '{}\n'); fs.utimesSync(t, 2000, 2000);
    fs.writeFileSync(path.join(proj, 'notes.txt'), 'x');
    const e = path.join(home, 'sessions-panel', 'events', 'b.jsonl'); fs.writeFileSync(e, '{}\n'); fs.utimesSync(e, 1000, 1000);
    expect(await silenceInputs(['/w/repo'], ['b'])).toEqual({ newestTranscriptMtime: 2_000_000, lastEventTs: 1_000_000, installedAt: undefined });
  });
});
