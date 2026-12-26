# Agaizer

iPhone app and Mac daemon to follow the AI agents running in tmux from your phone: status, screen, text and key input,
approval of permission requests, launching new agents, and Mac stats (CPU, GPU, RAM, temperatures, tokens/s).
It supports several Macs, Face ID, light and dark themes, and an alert when an agent finishes.

A personal project, not intended for the App Store. The app interface is in Italian.

| Agent | Status and screen | Approvals from the app |
|---|---|---|
| Claude Code | yes | yes |
| Codex | yes | yes, with `approvals_reviewer = "user"` in `~/.codex/config.toml` |
| opencode | yes | with keys only |
| pi | yes | never asks for permission |

## Requirements
macOS with tmux and Node 22, Xcode, an iPhone running iOS 26 or later. Optional: `brew install macmon` for the Mac stats.

## Installation
1. Mac: `node server/install.mjs install`. It adds a background service and the Claude Code and Codex hooks; `uninstall` removes them.
2. iPhone: open `ios/Agaizer.xcodeproj`, pick your team and press Run. With a free Apple account, repeat this every 7 days.
3. Pairing: `node ~/.agaizer/app/main.mjs pair <mac-ip>` prints the link to paste into the app and the [ntfy](https://ntfy.sh) channel for alerts.

To follow more than one Mac, install the daemon on each and pair it from "Aggiungi un Mac" in the app.

## Security
The pairing link contains a token equivalent to a shell on your Mac: never share it.
The daemon listens on port 8787 and accepts private addresses only: away from home, use a VPN and do not open ports on your router.

## Development
Rules and commands are in [AGENTS.md](AGENTS.md), the API contract in [docs/API.md](docs/API.md), tasks in [docs/TASKS.md](docs/TASKS.md) (in Italian).
