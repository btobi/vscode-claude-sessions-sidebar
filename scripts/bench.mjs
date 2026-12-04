// Benchmark on a 50 MB transcript-like file. Fails if any median > 50 ms.
// 1. scanBackward for one usage line near the end.
// 2. readTranscriptInfo (usage + ai-title + optional custom-title) where the file has neither title line:
//    the worst case, scanning the whole 8 MB window; raw-line hints must keep it from JSON.parsing everything.
import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-sessions-bench-'));
const LIMIT_MS = 50;

async function load(entry, name) {
  const built = await esbuild.build({ entryPoints: [path.join(root, entry)], bundle: true, platform: 'node', format: 'esm', write: false });
  const modFile = path.join(tmp, name);
  fs.writeFileSync(modFile, built.outputFiles[0].text);
  return import(pathToFileURL(modFile).href);
}

async function median(label, run) {
  const times = [];
  for (let i = 0; i < 5; i++) {
    const t0 = process.hrtime.bigint();
    await run();
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  const m = times[2];
  console.log(`${label}: ${m.toFixed(1)} ms`);
  if (m > LIMIT_MS) {
    console.error(`FAIL: ${label} median exceeds ${LIMIT_MS} ms`);
    process.exitCode = 1;
  }
}

try {
  const { scanBackward } = await load('src/transcript/tailReader.ts', 'tailReader.mjs');
  const { readTranscriptInfo } = await load('src/transcript/transcript.ts', 'transcript.mjs');

  // 50 MB: big filler lines (~100 KB each) plus one usage line near the end; no ai-title / custom-title lines.
  const file = path.join(tmp, 'big.jsonl');
  const filler = JSON.stringify({ type: 'user', pad: 'x'.repeat(100 * 1024) }) + '\n';
  const fd = fs.openSync(file, 'w');
  let written = 0;
  const target = 50 * 1024 * 1024;
  const usage = JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { usage: { input_tokens: 1 } } }) + '\n';
  while (written < target) {
    written += fs.writeSync(fd, filler);
  }
  fs.writeSync(fd, usage);
  for (let i = 0; i < 3; i++) fs.writeSync(fd, filler);
  fs.closeSync(fd);

  await median('scanBackward on 50 MB', async () => {
    const r = await scanBackward(file, { usage: (o) => o.message?.usage !== undefined });
    if (!r.usage) throw new Error('usage line not found');
  });
  await median('readTranscriptInfo on 50 MB (no title lines)', async () => {
    const info = await readTranscriptInfo(file);
    if (info?.contextTokens !== 1) throw new Error('usage line not found');
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
