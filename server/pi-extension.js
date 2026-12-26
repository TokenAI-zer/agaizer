import http from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ignore = () => {};
const finite = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function perSecond(amount, durationMs) {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(durationMs) || durationMs <= 0) return null;
  return amount * 1000 / durationMs;
}

function send(socketPath, pane, value) {
  try {
    const body = JSON.stringify(value);
    const req = http.request({
      socketPath,
      method: 'POST',
      path: `/hook?agent=pi&pane=${encodeURIComponent(pane)}`,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      try {
        res.on('error', ignore);
        res.resume();
      } catch { /* Ignore response errors. */ }
    });
    req.on('error', ignore);
    req.setTimeout(1000, () => req.destroy());
    req.unref?.();
    req.end(body);
  } catch {
    // Pi must continue even when the local daemon is unavailable.
  }
}

export default function (pi) {
  const pane = process.env.TMUX_PANE;
  if (!pane) return;
  const home = process.env.AGAIZER_HOME || join(homedir(), '.agaizer');
  const socketPath = join(home, 'hook.sock');
  let requestAt = null;
  let firstTokenAt = null;

  const reset = () => {
    requestAt = null;
    firstTokenAt = null;
  };

  pi.on('before_provider_request', () => {
    try {
      requestAt = Date.now();
      firstTokenAt = null;
    } catch { /* Ignore extension errors. */ }
  });

  pi.on('message_update', (event) => {
    try {
      if (event.message?.role === 'assistant' && firstTokenAt === null) firstTokenAt = Date.now();
    } catch { /* Ignore extension errors. */ }
  });

  pi.on('message_end', (event, ctx) => {
    let assistant = false;
    try {
      const message = event?.message;
      assistant = message?.role === 'assistant';
      if (!assistant || !message.usage) return;
      const end = Date.now();
      const input = finite(message.usage.input);
      const output = finite(message.usage.output);
      const context = ctx?.getContextUsage?.() ?? {};
      const stats = {
        hook_event_name: 'Stats',
        tokensPerSecond: firstTokenAt === null ? null : perSecond(output, end - firstTokenAt),
        prefillPerSecond: input === null || input < 256 || requestAt === null || firstTokenAt === null
          ? null : perSecond(input, firstTokenAt - requestAt),
        contextUsed: finite(message.usage.totalTokens),
        contextWindow: finite(context.contextWindow),
        at: end,
      };
      send(socketPath, pane, stats);
    } catch { /* Never interfere with Pi. */ } finally {
      if (assistant) reset();
    }
  });

  pi.on('session_start', () => {
    try {
      reset();
      send(socketPath, pane, { hook_event_name: 'SessionStart' });
    } catch { /* Never interfere with Pi. */ }
  });
}
