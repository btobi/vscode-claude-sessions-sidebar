import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { listSubagentIds, readSubagentDetails, subagentDir } from '../../src/transcript/subagents';

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subagents-'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const usageLine = (model: string, inp: number, out: number) =>
  JSON.stringify({
    type: 'assistant',
    isSidechain: true,
    message: {
      model,
      usage: { input_tokens: inp, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: out },
    },
  }) + '\n';

const writeMeta = (id: string, meta: object) =>
  fs.writeFileSync(path.join(tmp, `agent-${id}.meta.json`), JSON.stringify(meta));

describe('subagents', () => {
  it('builds the subagent dir', () => {
    expect(subagentDir('/p/slug/s1.jsonl', 's1')).toBe(path.join('/p/slug', 's1', 'subagents'));
  });

  it('reads meta description and type', async () => {
    writeMeta('a1', { agentType: 'general-purpose', description: 'Verify API', model: 'sonnet', spawnDepth: 1 });
    expect(await readSubagentDetails(tmp, 'a1')).toEqual({
      agentType: 'general-purpose',
      description: 'Verify API',
      model: 'sonnet',
    });
  });

  it('model falls back to transcript when meta lacks it', async () => {
    writeMeta('a2', { agentType: 'Explore', description: 'd' });
    fs.writeFileSync(path.join(tmp, 'agent-a2.jsonl'), usageLine('claude-sonnet-5-5', 1, 2));
    expect((await readSubagentDetails(tmp, 'a2')).model).toBe('claude-sonnet-5-5');
  });

  it('prefers the transcript model over a meta alias', async () => {
    writeMeta('a3', { agentType: 'x', model: 'sonnet' });
    fs.writeFileSync(path.join(tmp, 'agent-a3.jsonl'), usageLine('claude-sonnet-5-5', 1, 2));
    expect((await readSubagentDetails(tmp, 'a3')).model).toBe('claude-sonnet-5-5');
  });

  it('tokens from newest usage line', async () => {
    fs.writeFileSync(
      path.join(tmp, 'agent-a4.jsonl'),
      usageLine('m', 100, 5) + usageLine('m', 200, 7) + JSON.stringify({ type: 'user' }) + '\n',
    );
    // 200 + 10 + 20 + 7
    expect((await readSubagentDetails(tmp, 'a4')).tokens).toBe(237);
  });

  it('missing files yield {}', async () => {
    expect(await readSubagentDetails(path.join(tmp, 'nope'), 'zz')).toEqual({});
    fs.writeFileSync(path.join(tmp, 'agent-bad.meta.json'), '{not json');
    expect(await readSubagentDetails(tmp, 'bad')).toEqual({});
  });

  it('lists ids from file names', async () => {
    fs.writeFileSync(path.join(tmp, 'agent-b.jsonl'), '');
    fs.writeFileSync(path.join(tmp, 'agent-a.jsonl'), '');
    fs.writeFileSync(path.join(tmp, 'agent-a.meta.json'), '{}');
    fs.writeFileSync(path.join(tmp, 'other.txt'), '');
    expect(await listSubagentIds(tmp)).toEqual(['a', 'b']);
    expect(await listSubagentIds(path.join(tmp, 'missing'))).toEqual([]);
  });
});
