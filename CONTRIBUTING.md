# Contributing

Thank you for your help. Bug reports, ideas and pull requests are welcome.

## Before you start

- For a large change, open an issue first. Describe the problem and your solution.
- Read [context/invariants.md](context/invariants.md) before you change hook, store, view model or webview code.

## Set up

```bash
npm ci
npm run build
```

To start the extension in a development window, press F5 in VS Code ("Run Extension").

## Protect your real Claude Code data

Do not use your real `~/.claude` folder in tests or manual runs. Set `CLAUDE_SESSIONS_HOME` to a temporary folder. The "Run Extension (fixtures)" launch configuration does this for you.

## Verify your change

```bash
npm run typecheck
npm test
npm run test:int   # only for wiring or UI changes; downloads VS Code
```

All commands must pass before you open a pull request. CI runs `typecheck` and `test` on every push and pull request.

## Pull requests

- Keep one topic per pull request.
- Add or change tests for each behaviour change.
- Add a line to `CHANGELOG.md` under "Unreleased".
- Do not attach event logs or transcripts. They can contain private paths and session data.
