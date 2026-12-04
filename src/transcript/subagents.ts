import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SubagentState } from '../types';
import { scanBackward } from './tailReader';
import { usageTokens } from './transcript';

export type SubagentDetails = Partial<Pick<SubagentState, 'description' | 'model' | 'tokens' | 'agentType'>>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function subagentDir(mainTranscript: string, sid: string): string {
  return path.join(path.dirname(mainTranscript), sid, 'subagents');
}

/** meta.json for type/description/model; tokens and preferred (full-id) model from the newest usage line. Never throws. */
export async function readSubagentDetails(dir: string, agentId: string): Promise<SubagentDetails> {
  const out: SubagentDetails = {};
  let meta: any;
  try {
    meta = JSON.parse(await fs.promises.readFile(path.join(dir, `agent-${agentId}.meta.json`), 'utf8'));
  } catch {
    meta = undefined;
  }
  if (meta && typeof meta === 'object') {
    const agentType = str(meta.agentType);
    const description = str(meta.description);
    const model = str(meta.model);
    if (agentType) out.agentType = agentType;
    if (description) out.description = description;
    if (model) out.model = model;
  }
  try {
    const found = await scanBackward(path.join(dir, `agent-${agentId}.jsonl`), {
      usage: (o) => o?.type === 'assistant' && !!o.message?.usage,
    });
    const u = found.usage;
    if (u) {
      const base = usageTokens(u.message.usage);
      if (base !== undefined) out.tokens = base + num(u.message.usage.output_tokens);
      const model = str(u.message.model);
      if (model) out.model = model;
    }
  } catch {
    // fail soft
  }
  return out;
}

export async function listSubagentIds(dir: string): Promise<string[]> {
  try {
    const names = await fs.promises.readdir(dir);
    return names
      .filter((n) => n.startsWith('agent-') && n.endsWith('.jsonl'))
      .map((n) => n.slice('agent-'.length, -'.jsonl'.length))
      .filter(Boolean)
      .sort();
  } catch {
    return [];
  }
}
