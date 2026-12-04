import * as esbuild from 'esbuild';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');
mkdirSync('dist', { recursive: true });

const builds = [
  { entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'] },
  { entryPoints: ['src/webview/main.ts'], outfile: 'dist/webview.js', platform: 'browser', format: 'iife', target: 'es2022' },
  { entryPoints: ['src/uninstall.ts'], outfile: 'dist/uninstall.js', platform: 'node', format: 'cjs', target: 'node20' },
].filter((b) => existsSync(b.entryPoints[0]));

const copies = [
  ['src/hook/sessions-hook.js', 'dist/sessions-hook.js'],
  ['src/webview/styles.css', 'dist/styles.css'],
];
const copyAll = () => copies.forEach(([from, to]) => existsSync(from) && copyFileSync(from, to));

for (const b of builds) {
  const opts = { bundle: true, sourcemap: true, logLevel: 'info', ...b };
  if (watch) await (await esbuild.context(opts)).watch();
  else await esbuild.build(opts);
}
copyAll();
