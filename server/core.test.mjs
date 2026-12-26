import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './core.mjs';

const TOKEN = 'segreto';
const PANE = '%3\tlavoro\t1\ttitolo\t/Users/x/progetto\tclaude\t/dev/ttys004\t0\n';

function fixture(overrides = {}) {
  const calls = [];
  const tmux = async (args) => {
    calls.push(args);
    if (args[0] === 'list-panes') return overrides.panes ?? PANE;
    if (args[0] === 'capture-pane') return overrides.screen ?? 'ultime righe';
    if (args[0] === 'send-keys') return '';
    throw new Error('comando inatteso');
  };
  const app = createApp({
    token: TOKEN,
    name: overrides.name,
    tmux,
    ps: overrides.ps || (async () => ''),
    now: () => 1234,
    onApproval: overrides.onApproval,
    approvalTimeoutMs: overrides.approvalTimeoutMs ?? 1000,
    readSystem: overrides.readSystem,
  });
  return { app, calls };
}

async function listen(handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

async function withServers(app, fn) {
  const apiServer = await listen(app.api);
  const hookServer = await listen(app.hook);
  try {
    await fn({
      api: `http://127.0.0.1:${apiServer.address().port}`,
      hook: `http://127.0.0.1:${hookServer.address().port}`,
    });
  } finally {
    await close(apiServer);
    await close(hookServer);
  }
}

async function call(base, path, { method = 'GET', body, token = TOKEN } = {}) {
  const headers = {};
  if (token !== null) headers.authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + path, { method, headers, body: payload });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { status: response.status, data, text };
}

function permissionBody(overrides = {}) {
  return {
    hook_event_name: 'PermissionRequest', tool_name: 'Bash',
    tool_input: { command: 'echo ciao' }, cwd: '/Users/x/progetto', ...overrides,
  };
}

function hookRequest(base, body, signal) {
  return fetch(`${base}/hook?agent=claude&pane=%253`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal,
  }).then((response) => ({ response }), (error) => ({ error }));
}

function born() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

async function waitFor(check) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('condizione non raggiunta');
}

test('401 senza token', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/state', { token: null });
    assert.equal(res.status, 401);
    assert.ok(res.data.error);
  });
});

test('hook senza token e allow, waiting e seconda decisione 409', async () => {
  const notification = born();
  let approval;
  const { app } = fixture({
    onApproval: (value) => { approval = value; notification.resolve(value); },
  });
  await withServers(app, async ({ api, hook }) => {
    const hookResult = hookRequest(hook, permissionBody({ id: 'forato' }));
    const created = await notification.promise;
    assert.notEqual(created.id, 'forato');
    assert.match(created.id, /^[0-9a-f-]{36}$/);
    assert.equal(created.pane, '%3');
    assert.equal(created.createdAt, 1234);
    const state = await call(api, '/state');
    assert.equal(state.data.agents[0].status, 'waiting');
    assert.equal(state.data.approvals.length, 1);
    const allowed = await call(api, `/approvals/${created.id}`, { method: 'POST', body: { decision: 'allow' } });
    assert.equal(allowed.status, 200);
    assert.deepEqual(allowed.data, { ok: true });
    const { response, error } = await hookResult;
    assert.ifError(error);
    assert.deepEqual(await response.json(), {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest', decision: { behavior: 'allow' },
      },
    });
    const second = await call(api, `/approvals/${created.id}`, { method: 'POST', body: { decision: 'allow' } });
    assert.equal(second.status, 409);
    assert.equal(approval.id, created.id);
  });
});

test('deny restituisce il messaggio al terminale', async () => {
  const notification = born();
  const { app } = fixture({ onApproval: notification.resolve });
  await withServers(app, async ({ api, hook }) => {
    const hookResult = hookRequest(hook, permissionBody());
    const created = await notification.promise;
    const denied = await call(api, `/approvals/${created.id}`, { method: 'POST', body: { decision: 'deny' } });
    assert.equal(denied.status, 200);
    const { response, error } = await hookResult;
    assert.ifError(error);
    assert.deepEqual(await response.json(), {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'Negato dal telefono' },
      },
    });
  });
});

test('scadenza con corpo vuoto', async () => {
  const notification = born();
  const { app } = fixture({ onApproval: notification.resolve, approvalTimeoutMs: 20 });
  await withServers(app, async ({ api, hook }) => {
    const hookResult = hookRequest(hook, permissionBody());
    const created = await notification.promise;
    const { response, error } = await hookResult;
    assert.ifError(error);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
    const state = await call(api, '/state');
    assert.deepEqual(state.data.approvals, []);
    const decision = await call(api, `/approvals/${created.id}`, { method: 'POST', body: { decision: 'allow' } });
    assert.equal(decision.status, 409);
  });
});

test('connessione chiusa dall\'agente toglie la richiesta', async () => {
  const notification = born();
  const { app } = fixture({ onApproval: notification.resolve });
  await withServers(app, async ({ api, hook }) => {
    const controller = new AbortController();
    const hookResult = hookRequest(hook, permissionBody(), controller.signal);
    await notification.promise;
    controller.abort();
    const { error } = await hookResult;
    assert.ok(error);
    await waitFor(async () => (await call(api, '/state')).data.approvals.length === 0);
  });
});

test('eventi hook senza token aggiornano lo stato', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api, hook }) => {
    for (const [event, status] of [['UserPromptSubmit', 'working'], ['Stop', 'idle'], ['SessionStart', 'idle']]) {
      const response = await fetch(`${hook}/hook?agent=claude&pane=%253`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: event }),
      });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), '');
      assert.equal((await call(api, '/state')).data.agents[0].status, status);
    }
    await fetch(`${hook}/hook?agent=claude&pane=%253`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'SessionEnd' }),
    });
    assert.equal((await call(api, '/state')).data.agents[0].status, 'idle');
  });
});

test('id pane non valido', async () => {
  const { app, calls } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/abc/input', { method: 'POST', body: { text: 'ciao', enter: true } });
    assert.equal(res.status, 400);
    assert.equal(calls.length, 0);
  });
});

test('chiave non ammessa', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/3/input', { method: 'POST', body: { key: 'F12' } });
    assert.equal(res.status, 400);
  });
});

test('corpo oltre 64 KiB', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/3/input', { method: 'POST', body: { text: 'x'.repeat(64 * 1024 + 1) } });
    assert.equal(res.status, 413);
  });
});

test('hook accetta un corpo di 200 KiB', async () => {
  const { app } = fixture();
  await withServers(app, async ({ hook }) => {
    const response = await fetch(`${hook}/hook?agent=claude&pane=%253`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', padding: 'x'.repeat(200 * 1024) }),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
  });
});

test('state contiene il nome del Mac', async () => {
  const { app } = fixture({ name: 'Mac Studio' });
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/state');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.data), ['name', 'agents', 'approvals']);
    assert.equal(res.data.name, 'Mac Studio');
  });
});

test('tmux spento restituisce stato vuoto', async () => {
  const app = createApp({ token: TOKEN, tmux: async () => { throw new Error('no server'); } });
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/state');
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { agents: [], approvals: [] });
  });
});

test('input testo e chiave usano send-keys separati', async () => {
  const { app, calls } = fixture();
  await withServers(app, async ({ api }) => {
    const text = await call(api, '/panes/3/input', { method: 'POST', body: { text: 'ciao', enter: true } });
    assert.equal(text.status, 200);
    assert.deepEqual(calls.at(-2), ['send-keys', '-t', '%3', '-l', '--', 'ciao']);
    assert.deepEqual(calls.at(-1), ['send-keys', '-t', '%3', 'Enter']);
    const key = await call(api, '/panes/3/input', { method: 'POST', body: { key: 'Escape' } });
    assert.equal(key.status, 200);
    assert.deepEqual(calls.at(-1), ['send-keys', '-t', '%3', 'Escape']);
  });
});

test('sessione tmux chiamata pi non cambia i campi', async () => {
  const panes = '%3\tpi\t1\ttitolo\t/Users/x/progetto\tclaude\t/dev/ttys004\t0\n';
  const { app } = fixture({ panes });
  await withServers(app, async ({ api }) => {
    const state = await call(api, '/state');
    assert.equal(state.data.agents[0].session, 'pi');
    assert.equal(state.data.agents[0].agent, 'claude');
    assert.equal(state.data.agents[0].cwd, '/Users/x/progetto');
  });
});

test('riconosce un agente node tramite ps sul proprio tty', async () => {
  const panes = '%4\tlavoro\t2\ttitolo\t/tmp\tv22.23.2\t/dev/ttys009\t0\n';
  const { app } = fixture({
    panes,
    ps: async (args) => {
      assert.deepEqual(args, ['-axo', 'tty=,command=']);
      return 'ttys009  node /opt/claude-code/cli.js\nttys010  codex\n';
    },
  });
  await withServers(app, async ({ api }) => {
    const state = await call(api, '/state');
    assert.equal(state.data.agents[0].agent, 'claude');
    assert.equal(state.data.agents[0].pane, '%4');
  });
});

test('non riconosce una sottostringa come agente', async () => {
  const panes = '%4\tlavoro\t2\ttitolo\t/tmp\tnode\t/dev/ttys009\t0\n';
  const { app } = fixture({ panes, ps: async () => 'ttys009  node /opt/not-claude-code-extra/cli.js\n' });
  await withServers(app, async ({ api }) => {
    const state = await call(api, '/state');
    assert.deepEqual(state.data.agents, []);
  });
});

test('screen restituisce al massimo le ultime 200 righe', async () => {
  const screen = Array.from({ length: 250 }, (_, i) => `riga ${i + 1}`).join('\n') + '\n';
  const { app } = fixture({ screen });
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/3/screen');
    assert.equal(res.status, 200);
    const lines = res.data.text.trimEnd().split('\n');
    assert.equal(lines.length, 200);
    assert.equal(lines[0], 'riga 51');
    assert.equal(lines.at(-1), 'riga 250');
  });
});

test('detail usa il comando e tronca con il marcatore', async () => {
  const notification = born();
  let approval;
  const { app } = fixture({ onApproval: (value) => { approval = value; notification.resolve(value); } });
  await withServers(app, async ({ api, hook }) => {
    const hookResult = hookRequest(hook, permissionBody({ tool_input: { command: 'x'.repeat(5000) } }));
    await notification.promise;
    assert.equal(approval.detail.length, 4000);
    assert.ok(approval.detail.endsWith('… [troncato]'));
    const created = approval;
    await call(api, `/approvals/${created.id}`, { method: 'POST', body: { decision: 'allow' } });
    await hookResult;
  });
});

test('metrics unisce sistema e token al secondo dal transcript indicato dagli hook', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agz-'));
  const file = join(dir, 's.jsonl');
  await writeFile(file, [
    { timestamp: '2026-01-01T00:00:00Z', message: { role: 'user' } },
    { type: 'riga-senza-orario' },
    { timestamp: '2026-01-01T00:00:02Z', message: { role: 'assistant', id: 'a', usage: { output_tokens: 100 } } },
  ].map((r) => JSON.stringify(r)).join('\n'));
  const { app } = fixture({ readSystem: async () => ({ system: { cpu: 0.5 } }) });
  try {
    await withServers(app, async ({ api, hook }) => {
      assert.deepEqual((await call(api, '/metrics')).data, { system: { cpu: 0.5 }, tokens: [] });
      await hookRequest(hook, { hook_event_name: 'SessionStart', transcript_path: file });
      const { data } = await call(api, '/metrics');
      assert.deepEqual(data.tokens, [{ pane: '%3', agent: 'claude', tokensPerSecond: 50, at: Date.parse('2026-01-01T00:00:02Z') }]);
      assert.equal((await call(api, '/metrics', { token: null })).status, 401);
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('senza hook lo stato segue l\'attività della finestra tmux', async () => {
  const status = async (secondsAgo) => {
    const at = Math.floor(Date.now() / 1000) - secondsAgo;
    const { api } = createApp({ token: 'x', tmux: async () => `%3\tlavoro\t1\tt\t/tmp\tpi\t/dev/ttys004\t${at}\n` });
    let body = '';
    await api({ method: 'GET', url: '/state', headers: { authorization: 'Bearer x' } },
      { writeHead() {}, end(text) { body = text; } });
    return JSON.parse(body).agents[0].status;
  };
  assert.equal(await status(0), 'working');
  assert.equal(await status(30), 'idle');
});
