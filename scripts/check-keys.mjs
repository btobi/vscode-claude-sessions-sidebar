// Fails when any keybinding contributed by this extension equals a known default (VS Code or Claude Code) key.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const defaults = JSON.parse(readFileSync(join(root, 'test/fixtures/default-keybindings.json'), 'utf8')).keybindings;

const ALIAS = { command: 'cmd', meta: 'cmd', win: 'cmd', option: 'alt', control: 'ctrl' };
const MODS = ['alt', 'cmd', 'ctrl', 'shift'];
/** Lowercase, canonical modifier names, modifiers sorted, key last. */
export function normalize(k) {
  const parts = k.toLowerCase().split('+').map(p => ALIAS[p] ?? p);
  const key = parts.pop();
  return [...parts.filter(p => MODS.includes(p)).sort(), key].join('+');
}

const ours = (pkg.contributes?.keybindings ?? []).flatMap(b => {
  const out = [{ command: b.command, key: normalize(b.key), platform: 'win/linux' }];
  if (b.mac) out.push({ command: b.command, key: normalize(b.mac), platform: 'mac' });
  return out;
});

const clashes = [];
for (const o of ours) {
  for (const d of defaults) {
    if (normalize(d.key) !== o.key) continue;
    // Platform-specific default only collides on that platform.
    const dp = d.platform;
    const applies = dp === 'all' || (dp === 'mac') === (o.platform === 'mac');
    if (applies) clashes.push(`${o.command} (${o.platform}) ${o.key} == ${d.command}`);
  }
}
if (clashes.length) {
  console.error(clashes.join('\n'));
  process.exit(1);
}
console.log('no collisions');
