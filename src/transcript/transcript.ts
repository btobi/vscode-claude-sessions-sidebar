import * as fs from 'node:fs';
import type { TranscriptInfo } from '../types';
import { scanBackward } from './tailReader';

const loggedFailures = new Set<string>();

/** input + cache_creation + cache_read tokens; missing parts count 0; undefined if `u` is not an object. */
export function usageTokens(u: any): number | undefined {
  if (!u || typeof u !== 'object') return undefined;
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens);
}

/** Text Claude Code writes as a user line when the user interrupts a turn (Esc); no hook fires for it. */
const INTERRUPT_MARKER = '[Request interrupted by user';

function isInterrupt(o: any): boolean {
  if (o?.type !== 'user' || o.isSidechain) return false;
  const c = o.message?.content;
  if (typeof c === 'string') return c.startsWith(INTERRUPT_MARKER);
  return Array.isArray(c) && c.some((p: any) => p?.type === 'text' && typeof p.text === 'string' && p.text.startsWith(INTERRUPT_MARKER));
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** ISO timestamp → epoch ms; undefined when absent or unparsable. */
function isoMs(v: unknown): number | undefined {
  if (typeof v !== 'string') return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : undefined;
}

export interface ReadTranscriptOptions {
  /**
   * Keep scanning until a custom-title line is found (or the scan limit is hit). Off by default:
   * most transcripts have none, and searching for it would read the full 8 MB window every time.
   */
  requireCustomTitle?: boolean;
}

/**
 * Reads the newest usage/title lines of a transcript. `customTitle` is only reported when it is
 * found before usage and ai-title (unless `requireCustomTitle`). Fails soft: undefined on error, logged once per file.
 */
export async function readTranscriptInfo(
  file: string,
  log?: (msg: string) => void,
  opts: ReadTranscriptOptions = {},
): Promise<TranscriptInfo | undefined> {
  try {
    const stat = await fs.promises.stat(file);
    const found = await scanBackward(file, {
      usage: (o) => o?.type === 'assistant' && !o.isSidechain && !!o.message?.usage,
      title: (o) => o?.type === 'ai-title',
      custom: (o) => o?.type === 'custom-title',
      interrupt: isInterrupt,
    }, {
      hint: { usage: '"usage"', title: '"ai-title"', custom: '"custom-title"', interrupt: INTERRUPT_MARKER },
      // Only an interrupt newer than the usage line matters (a later turn's hooks supersede older ones).
      optional: opts.requireCustomTitle ? ['interrupt'] : ['custom', 'interrupt'],
    });
    const u = found.usage;
    const branch = str(u?.gitBranch);
    return {
      contextTokens: u ? usageTokens(u.message.usage) : undefined,
      usageTs: isoMs(u?.timestamp),
      interruptTs: isoMs(found.interrupt?.timestamp),
      model: str(u?.message?.model),
      requestedModel: str(u?.requestedModel),
      effort: str(u?.effort),
      gitBranch: branch === 'HEAD' ? undefined : branch,
      entrypoint: str(u?.entrypoint),
      version: str(u?.version),
      aiTitle: str(found.title?.aiTitle),
      customTitle: str(found.custom?.customTitle) ?? str(found.custom?.title),
      mtimeMs: stat.mtimeMs,
    };
  } catch (e) {
    if (log && !loggedFailures.has(file)) {
      loggedFailures.add(file);
      log(`transcript read failed for ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return undefined;
  }
}
