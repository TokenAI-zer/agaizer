# Agaizer: guide for coding agents

iPhone app and Mac daemon to follow AI agents running in tmux: status, screen, input, permission approvals, launching agents.
People: start from [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Read first
- [docs/API.md](docs/API.md): the contract between daemon and app. Change it in the same commit as the code on both sides.

## Layout
- `server/`: daemon. Node 22, ES modules, no npm dependencies.
  - `core.mjs` HTTP routes, tmux scan, approvals. `agents.mjs` launching agents and finished-work alerts. `metrics.mjs` Mac stats, tokens/s and context. `pi-extension.js` sends pi's numbers.
  - `main.mjs` certificate, pairing, network filter, ntfy. `hook.sh` bridge for Claude Code and Codex hooks. `install.mjs` installer.
- `ios/Agaizer/`: SwiftUI app, Swift 6, iOS 26+, no third-party dependencies.
  - `Fleet` holds all paired Macs, `AppModel` is one Mac, `Client` is HTTPS with certificate pinning, `AppLock` is Face ID.

## Rules
- Write the least code that works. No dependencies and no features nobody asked for.
- The pairing token is equivalent to a shell on the Mac: never put it in logs, code, tests, docs or screenshots.
- Never build shell command strings: use `execFile` with an argument array. Text for tmux goes through `send-keys -l --`.
- ntfy is a public service: alerts carry a fixed text, never names, paths or commands.
- Do not run `install.mjs`, edit `~/.claude` or `~/.codex`, or kill tmux sessions you did not create, unless the user asks.
- Use an isolated tmux (`tmux -L test`) and `AGAIZER_HOME`/`AGAIZER_PORT` for manual tests.
- Original work only: no code, text, artwork or icons from other apps.
- Interface strings go through `L("English text")` with en, fr, es, it, de in `Localizable.xcstrings`. Docs, issues and commit messages: English.

## Traps already hit
- Keep `.navigationBarTitleDisplayMode(.inline)` in `AgentDetailView`: with a large title the layout loops forever and the app freezes.
- Two Macs can have the same pane id (`%0`): always pair it with the Mac's fingerprint.
- The certificate needs `named_curve`, or Apple's TLS rejects it while Node accepts it (`tls.test.mjs`).
- Face ID makes the app `.inactive`: lock on `.background` only.
- Codex runs hooks from a shared background server, without `TMUX_PANE`: the daemon matches the pane by folder. `codex --no-daemon` keeps the pane.
- `L("...")` needs an explicit `en` value in the catalog, or `en.lproj` is not built and English falls back to the phone's language.
- A view that uses `L` must read `language` in its body, or it is not redrawn when the language changes.
- `tmux has-session -t name` also matches prefixes: use `=name`.

## Check your work
- Daemon: `node --test --test-timeout=15000 server/*.test.mjs`
- App: `xcodebuild -project ios/Agaizer.xcodeproj -scheme Agaizer -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build`
- Report the real result. If something fails or was not tested, say so.
