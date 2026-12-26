# API contract v1

The daemon listens on `0.0.0.0:8787` and does not care about the network type: LAN, VPN or Tailscale only change
the `host` in the pairing link. HTTPS only, with a self-signed certificate: the app accepts just the certificate whose
SHA-256 fingerprint (DER, lowercase hex) it received when pairing. Connections from public addresses are dropped.
Every HTTPS request carries `Authorization: Bearer <token>`, otherwise 401. Bodies and responses are UTF-8 JSON.
Errors: `{"error":"text"}` with 400, 401, 404, 409 (request already decided or expired), 413 (body over 64 KiB; 4 MiB for `/hook`), 500.
Error texts are in Italian.

Pairing: `agaizer://pair?host=<ip>&port=8787&token=<token>&fp=<fingerprint>`. `agaizer://open` just opens the app.

## GET /state
```json
{"name":"Mac Studio",
 "agents":[{"pane":"%3","session":"work","window":"1","title":"title","cwd":"/Users/x/project",
  "agent":"claude","status":"waiting"}],
 "approvals":[{"id":"uuid","pane":"%3","agent":"claude","tool":"Bash","detail":"rm -rf build",
  "cwd":"/Users/x/project","createdAt":1798285627000}]}
```
- `name`: the Mac's name. Optional for the app: older daemons do not send it.
- `agent`: `claude` | `codex` | `opencode` | `pi`. Panes without an agent are not listed.
- `status`: `waiting` (has a pending approval) | `working` | `idle`. The app shows any other value as unknown.
  Without hook events (pi, opencode, sessions opened before installing) it comes from tmux: `working` if the window
  produced output in the last 5 seconds, otherwise `idle`.
- `approvals[].pane` is `null` if the agent is not in tmux. `createdAt` is in milliseconds.

## GET /panes/{pane}/screen
`{"text":"..."}`: last 200 lines, plain text. `{pane}` is the id without `%`, for example `/panes/3/screen`.

## POST /panes/{pane}/input
`{"text":"hello","enter":true}` or `{"key":"Escape"}`. Response `{"ok":true}`.
Allowed keys: `Enter`, `Escape`, `Up`, `Down`, `Tab`, `C-c`. Only panes listed in `/state`.

## GET /folders
`{"folders":["/Users/x/project"]}`: folders suggested for launching an agent. At most 50, no duplicates, existing only.
Folders of open agents first, then the projects known to Claude Code.

## POST /agents
`{"agent":"claude","cwd":"/Users/x/project"}`. Opens a new tmux session in the folder and starts the agent. Response `{"pane":"%5"}`.
`agent` must be one of the four above and `cwd` the absolute path of an existing folder, otherwise 400.
The agent appears in `/state` after a few seconds.

## POST /approvals/{id}
`{"decision":"allow"}` or `{"decision":"deny"}`. Response `{"ok":true}`. A decision counts only once.

## GET /metrics
Called only while the "Mac" tab is open. Ratios from 0 to 1, memory in bytes, temperatures in °C, power in watts.
```json
{"system":{"cpu":0.14,"gpu":0.99,"ramUsed":110115782656,"ramTotal":137438953472,"swapUsed":685768704,
  "cpuTemp":75.8,"gpuTemp":76.2,"fans":[3458,3728],"power":107.8},
 "tokens":[{"pane":"%3","agent":"pi","tokensPerSecond":51.9,"prefillPerSecond":1281.4,
  "contextUsed":88814,"contextWindow":524288,"at":1798285627000}]}
```
- `system` is `null` if `macmon` is missing or does not answer. Any inner value can be `null`.
- `tokens` holds the statistics of each agent's last finished response, not live values; `at` is when it ended.
  - `tokensPerSecond`: decode speed. For pi it excludes the wait for the first token; for Claude Code and Codex it can include it.
  - `prefillPerSecond`: prompt tokens not read from cache / time to first token. Only pi and Codex (first response of the turn);
    `null` below 256 uncached tokens, where it would only measure latency.
  - `contextUsed`, `contextWindow`: tokens in the context and its maximum. `contextWindow` is `null` when unknown.
  - Any value can be `null`. Agents without data (opencode, pi without the extension) are not listed.

## Local hooks: Unix socket `~/.agaizer/hook.sock` (mode 0600)
No token: the file permission protects it.
`POST /hook?agent=claude|codex|pi&pane=%253` with the JSON the agent passes to the hook on stdin.
- `PermissionRequest`: the connection stays open until a decision or 600 s. With a decision it answers
  `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`
  (for a denial `"behavior":"deny","message":"Negato dal telefono"`). On expiry the body is empty and the user decides
  in the terminal. If the agent closes the connection, the request disappears from `/state`.
- Without `pane`, a Codex event is assigned to the only Codex agent open in the same `cwd`; if there are none or several it stays `null`.
- `UserPromptSubmit` sets `working`; `Stop` and `SessionStart` set `idle`; `SessionEnd` clears the status. Empty body.
- `Stats` (pi only, sent by `pi-extension.js`): `{"hook_event_name":"Stats","tokensPerSecond","prefillPerSecond","contextUsed","contextWindow","at"}`,
  numbers or `null`. Replaces the pane's previous statistics; `SessionStart` from pi clears them. pi's status still comes from tmux.
- If the daemon is off, the hook script exits with 0 and no output: the agent behaves as if Agaizer were not installed.

## Alerts
Sent through ntfy with a fixed text: no names, paths or content.
- A permission request arrives.
- An agent goes from `working` to `idle` after about 30 seconds of work. Without hooks the end is noticed 5 seconds late,
  and those seconds count. Works for every agent.
