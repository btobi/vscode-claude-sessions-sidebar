import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readTranscriptInfo, usageTokens } from '../../src/transcript/transcript';

const fx = (n: string) => path.join(__dirname, '../fixtures/transcripts', n);

describe('readTranscriptInfo', () => {
  it('computes input-only tokens', async () => {
    const i = await readTranscriptInfo(fx('basic.jsonl'));
    expect(i?.contextTokens).toBe(71375);
    expect(i?.model).toBe('claude-opus-test');
    expect(i?.requestedModel).toBe('opus');
    expect(i?.effort).toBe('high');
    expect(i?.gitBranch).toBe('feature/x');
    expect(i?.entrypoint).toBe('cli');
    expect(i?.version).toBe('2.1.318');
    expect(i?.customTitle).toBe('My name');
    expect(i?.mtimeMs).toBeGreaterThan(0);
  });
  it('skips sidechain lines', async () => {
    const i = await readTranscriptInfo(fx('sidechain.jsonl'));
    expect(i?.contextTokens).toBe(15);
    expect(i?.model).toBe('main-model');
  });
  it('newest ai-title wins', async () => {
    expect((await readTranscriptInfo(fx('basic.jsonl')))?.aiTitle).toBe('Newest title');
  });
  it('HEAD branch becomes undefined', async () => {
    expect((await readTranscriptInfo(fx('head-branch.jsonl')))?.gitBranch).toBeUndefined();
  });
  it('returns undefined fields for empty file', async () => {
    const i = await readTranscriptInfo(fx('empty.jsonl'));
    expect(i).toBeDefined();
    expect(i?.contextTokens).toBeUndefined();
    expect(i?.aiTitle).toBeUndefined();
    expect(i?.mtimeMs).toBeGreaterThan(0);
  });
  it('usageTs comes from the usage line timestamp; an older custom-title is optional unless required', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-'));
    try {
      const f = path.join(dir, 't.jsonl');
      fs.writeFileSync(f, [
        { type: 'custom-title', customTitle: 'Old name' },
        { type: 'ai-title', aiTitle: 'AI' },
        { type: 'assistant', timestamp: '2026-11-06T10:00:00.000Z', message: { model: 'm', usage: { input_tokens: 7 } } },
      ].map(o => JSON.stringify(o)).join('\n') + '\n');
      const quick = await readTranscriptInfo(f);
      expect(quick?.usageTs).toBe(Date.parse('2026-11-06T10:00:00.000Z'));
      expect(quick?.contextTokens).toBe(7);
      expect(quick?.aiTitle).toBe('AI');
      expect(quick?.customTitle).toBeUndefined(); // scan stopped at usage + ai-title
      expect((await readTranscriptInfo(f, undefined, { requireCustomTitle: true }))?.customTitle).toBe('Old name');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('interruptTs is the newest main-session interrupt marker; sidechain markers are ignored', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-'));
    try {
      const f = path.join(dir, 't.jsonl');
      const marker = (ts: string, text: string, isSidechain = false) =>
        ({ type: 'user', isSidechain, timestamp: ts, message: { role: 'user', content: [{ type: 'text', text }] } });
      fs.writeFileSync(f, [
        { type: 'ai-title', aiTitle: 'AI' },
        { type: 'assistant', timestamp: '2026-11-06T10:00:00.000Z', message: { model: 'm', usage: { input_tokens: 7 } } },
        marker('2026-11-06T10:00:05.000Z', '[Request interrupted by user for tool use]'),
        marker('2026-11-06T10:00:09.000Z', '[Request interrupted by user]', true),
        { type: 'queue-operation' },
      ].map(o => JSON.stringify(o)).join('\n') + '\n');
      const i = await readTranscriptInfo(f);
      expect(i?.interruptTs).toBe(Date.parse('2026-11-06T10:00:05.000Z'));
      expect(i?.contextTokens).toBe(7);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('interruptTs is undefined when the newest usage line is newer than any interrupt', async () => {
    expect((await readTranscriptInfo(fx('basic.jsonl')))?.interruptTs).toBeUndefined();
  });
  it('missing file → undefined, logged once', async () => {
    const log = vi.fn();
    const f = fx('does-not-exist.jsonl');
    expect(await readTranscriptInfo(f, log)).toBeUndefined();
    expect(await readTranscriptInfo(f, log)).toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('usageTokens', () => {
  it('sums parts, missing count 0, non-object undefined', () => {
    expect(usageTokens({ input_tokens: 2, cache_read_input_tokens: 3 })).toBe(5);
    expect(usageTokens(undefined)).toBeUndefined();
    expect(usageTokens('x')).toBeUndefined();
  });
});
