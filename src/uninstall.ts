// Plain Node entry for `vscode:uninstall`: no `vscode` import, never throws.
import * as fs from 'node:fs';
import { uninstall } from './hook/installer';
import { disabledFlagPath, heartbeatPath, panelDir } from './paths';

/**
 * Removes our hook entries. If that fails, the entries stay in settings.json, so the `disabled`
 * flag is written instead (the hook script checks it and stops writing events); the heartbeat is
 * only deleted after a successful removal.
 */
export async function runUninstall(): Promise<void> {
  let removed = false;
  try { removed = (await uninstall()).ok; } catch { /* treated as failed */ }
  if (removed) {
    try { fs.rmSync(heartbeatPath(), { force: true }); } catch { /* best effort */ }
    return;
  }
  try {
    fs.mkdirSync(panelDir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(disabledFlagPath(), `${Date.now()}\n`, { mode: 0o600 });
  } catch { /* best effort */ }
}

if (require.main === module) {
  runUninstall().finally(() => process.exit(0));
}
