import { defineConfig } from '@vscode/test-cli';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Isolated Claude home for the extension host: never the real ~/.claude.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-sessions-int-'));
const workspace = path.resolve('test/fixtures/workspace');
const codeBin = path.resolve('.vscode-test/vscode-darwin-arm64-1.145.2/Visual Studio Code.app/Contents/MacOS/Code');

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: workspace,
  launchArgs: ['--disable-extensions'],
  env: { CLAUDE_SESSIONS_HOME: home, CLAUDE_SESSIONS_TEST_WORKSPACE: workspace },
  mocha: { timeout: 20000 },
  // test-electron 2.5 still looks for MacOS/Electron; recent VS Code builds ship MacOS/Code.
  ...(process.platform === "darwin" && fs.existsSync(codeBin) ? { useInstallation: { fromPath: codeBin } } : {}),
});
