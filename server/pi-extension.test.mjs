import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = await readFile(new URL('./pi-extension.js', import.meta.url), 'utf8');
const { default: extension } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

function at(time, callback) {
  const original = Date.now;
  Date.now = () => time;
  try { return callback(); } finally { Date.now = original; }
}

async function waitFor(check) {
  for (let index = 0; index < 100; index++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('request not received');
}

async function harness(t) {
  const root = await mkdtemp(join(tmpdir(), 'agaizer-pi-'));
  const oldPane = process.env.TMUX_PANE, oldHome = process.env.AGAIZER_HOME;
  process.env.TMUX_PANE = '%3';
  process.env.AGAIZER_HOME = root;
  const requests = [], handlers = new Map();
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, body: JSON.parse(body) });
      res.end();
    });
  });
  server.listen(join(root, 'hook.sock'));
  await once(server, 'listening');
  extension({ on: (event, handler) => handlers.set(event, handler) });
  t.after(async () => {
    if (oldPane === undefined) delete process.env.TMUX_PANE; else process.env.TMUX_PANE = oldPane;
    if (oldHome === undefined) delete process.env.AGAIZER_HOME; else process.env.AGAIZER_HOME = oldHome;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  return { requests, handlers };
}

test('pi extension sends numeric Stats and SessionStart without message text', async (t) => {
  const { requests, handlers } = await harness(t);
  let result;
  at(1000, () => { result = handlers.get('before_provider_request')({ payload: { private: 'request' } }, {}); });
  assert.equal(result, undefined);
  at(1100, () => handlers.get('message_update')({ message: { role: 'assistant', content: 'first token' } }, {}));
  at(1150, () => handlers.get('message_update')({ message: { role: 'assistant', content: 'later token' } }, {}));
  at(1600, () => handlers.get('message_end')({
    message: { role: 'assistant', content: 'secret response', usage: { input: 300, output: 100, totalTokens: 800 } },
  }, { getContextUsage: () => ({ contextWindow: 1600 }) }));
  await waitFor(() => requests.length === 1);
  assert.equal(requests[0].url, '/hook?agent=pi&pane=%253');
  assert.deepEqual(requests[0].body, {
    hook_event_name: 'Stats', tokensPerSecond: 200, prefillPerSecond: 3000,
    contextUsed: 800, contextWindow: 1600, at: 1600,
  });
  assert.ok(!JSON.stringify(requests[0].body).includes('secret response'));

  at(2000, () => handlers.get('session_start')({}, {}));
  await waitFor(() => requests.length === 2);
  assert.deepEqual(requests[1].body, { hook_event_name: 'SessionStart' });
});

test('pi extension applies the prefill threshold and nulls invalid durations', async (t) => {
  const { requests, handlers } = await harness(t);
  at(1000, () => handlers.get('before_provider_request')({}, {}));
  at(1100, () => handlers.get('message_update')({ message: { role: 'assistant' } }, {}));
  at(1600, () => handlers.get('message_end')({ message: {
    role: 'assistant', usage: { input: 255, output: 100 },
  } }, { getContextUsage: () => ({ contextWindow: 1000 }) }));
  await waitFor(() => requests.length === 1);
  assert.equal(requests[0].body.prefillPerSecond, null);
  assert.equal(requests[0].body.tokensPerSecond, 200);
  assert.equal(requests[0].body.contextUsed, null);

  at(2000, () => handlers.get('before_provider_request')({}, {}));
  at(2100, () => handlers.get('message_update')({ message: { role: 'assistant' } }, {}));
  at(2100, () => handlers.get('message_end')({ message: {
    role: 'assistant', usage: { input: 256, output: 100 },
  } }, { getContextUsage: () => ({ contextWindow: 1000 }) }));
  await waitFor(() => requests.length === 2);
  assert.equal(requests[1].body.prefillPerSecond, 2560);
  assert.equal(requests[1].body.tokensPerSecond, null);
});

test('pi extension does nothing without TMUX_PANE', () => {
  const oldPane = process.env.TMUX_PANE;
  delete process.env.TMUX_PANE;
  try {
    const handlers = new Map();
    extension({ on: (event, handler) => handlers.set(event, handler) });
    assert.equal(handlers.size, 0);
  } finally {
    if (oldPane !== undefined) process.env.TMUX_PANE = oldPane;
  }
});
