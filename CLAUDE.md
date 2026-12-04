# Claude Sessions (VS Code extension)

- Read [context/invariants.md](context/invariants.md) before changing hook, store, view model or webview code.
- Which spec or ruling wins: [context/decisions.md](context/decisions.md).
- Verify: `npm run typecheck && npm test` (plus `npm run test:int` for wiring/UI changes).
- After every merge into `main`, install the update locally: `npm run install:local` (build, package, `code --install-extension --force`), then reload VS Code windows.
- Never touch the real `~/.claude` in tests or manual runs: set `CLAUDE_SESSIONS_HOME`.

If you change a rule listed in `context/`, edit that line in the same change.
