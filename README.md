# Agaizer

iPhone app and Mac daemon to follow the AI agents running in tmux from your phone: status, screen, text and key input,
approval of permission requests, launching new agents, Mac stats (CPU, GPU, RAM, temperatures) and agent statistics (decode and prefill speed, context used).
It supports several Macs, Face ID, light and dark themes, five languages (English, French, Spanish, Italian, German), and an alert when an agent finishes.

A young personal project, built largely with AI coding agents and used by its author. It has not had an independent
security review. It is not on the App Store: you build it yourself.

![Claude Code, Codex and pi running in tmux on the Mac, and the Agaizer app showing a permission request from Claude Code](docs/screenshot.png)

| Agent | Status and screen | Approvals from the app |
|---|---|---|
| Claude Code | yes | yes |
| Codex | yes | yes, with `approval_policy = "on-request"` and `approvals_reviewer = "user"` in `~/.codex/config.toml` |
| opencode | yes | with keys only |
| pi | yes | never asks for permission |

Statistics: context and decode speed for Claude Code, Codex and pi; prefill speed for Codex and pi. Not available for opencode yet.
Two Codex agents open in the same folder cannot be told apart, so they show no statistics.

## Requirements
An Apple Silicon Mac with tmux (Homebrew) and Node 22, Xcode, an iPhone running iOS 26 or later. Optional: `brew install macmon` for the Mac stats.

## Installation
1. Mac: `node server/install.mjs install`. It adds a background service and the Claude Code and Codex hooks, and a small pi extension that sends only numbers; `uninstall` removes them. Run `/reload` in open pi sessions.
2. iPhone: open `ios/Agaizer.xcodeproj`, pick your team, change the bundle identifier to one of your own and press Run. With a free Apple account, repeat this every 7 days.
3. Pairing: `node ~/.agaizer/app/main.mjs pair <mac-ip>` prints the link to paste into the app and the [ntfy](https://ntfy.sh) channel for alerts.

To follow more than one Mac, install the daemon on each and pair it from "Add a Mac" in the app.

## Security
The pairing link contains a token equivalent to a shell on your Mac: never share it.
The daemon listens on port 8787 and accepts private addresses only: away from home, use a VPN and do not open ports on your router.

## Contributing
Ideas, bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents should read [AGENTS.md](AGENTS.md).
The API contract is in [docs/API.md](docs/API.md). Design notes and task history in `docs/` are in Italian.

## License
[MIT](LICENSE)
