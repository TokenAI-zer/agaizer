import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './core.mjs';

const TOKEN = 'segreto';
const PANE = '%3\tlavoro\t1\ttitolo\t/Users/x/progetto\tclaude\t/dev/ttys004\t0\n';

function paneLine(activity = 0, cwd = '/Users/x/progetto') {
  return `%3\tlavoro\t1\ttitolo\t${cwd}\tclaude\t/dev/ttys004\t${activity / 1000}\n`;
}

function piPane(activity = 0) {
  return `%3\tlavoro\t1\ttitolo\t/Users/x/progetto\tpi\t/dev/ttys004\t${activity / 1000}\n`;
}

function fixture(overrides = {}) {
  const calls = [];
  const tmux = async (args) => {
    calls.push(args);
    if (args[0] === 'list-panes') return overrides.panes ?? PANE;
    if (args[0] === 'capture-pane') return overrides.screen ?? 'ultime righe';
    if (args[0] === 'has-session') {
      if (overrides.sessions?.includes(args[2].replace(/^=/, ''))) return '';
      throw new Error('sessione assente');
    }
    if (args[0] === 'new-session') {
      if (overrides.failNewSession) throw new Error('dettagli interni');
      return overrides.newPane ?? '%5\n';
    }
    if (args[0] === 'send-keys') return '';
    throw new Error('comando inatteso');
  };
  const app = createApp({
    token: TOKEN,
    name: overrides.name,
    tmux,
    ps: overrides.ps || (async () => ''),
    now: overrides.now || (() => 1234),
    onApproval: overrides.onApproval,
    onDone: overrides.onDone,
    approvalTimeoutMs: overrides.approvalTimeoutMs ?? 1000,
    readSystem: overrides.readSystem,
    claudeConfigPath: overrides.claudeConfigPath,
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

async function piHook(base, body) {
  const response = await fetch(`${base}/hook?agent=pi&pane=%253`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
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

test('401 without a token', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/state', { token: null });
    assert.equal(res.status, 401);
    assert.ok(res.data.error);
  });
});

test('hook without a token and allow, waiting and second decision 409', async () => {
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

test('deny returns the message to the terminal', async () => {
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
        decision: { behavior: 'deny', message: 'Denied from the phone' },
      },
    });
  });
});

test('expiration with an empty body', async () => {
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

test('connection closed by the agent removes the request', async () => {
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

test('hook events without a token update the state', async () => {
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

test('invalid pane ID', async () => {
  const { app, calls } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/abc/input', { method: 'POST', body: { text: 'ciao', enter: true } });
    assert.equal(res.status, 400);
    assert.equal(calls.length, 0);
  });
});

test('key not allowed', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/3/input', { method: 'POST', body: { key: 'F12' } });
    assert.equal(res.status, 400);
  });
});

test('body over 64 KiB', async () => {
  const { app } = fixture();
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/panes/3/input', { method: 'POST', body: { text: 'x'.repeat(64 * 1024 + 1) } });
    assert.equal(res.status, 413);
  });
});

test('hook accepts a 200 KiB body', async () => {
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

test('state contains the Mac name', async () => {
  const { app } = fixture({ name: 'Mac Studio' });
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/state');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.data), ['name', 'agents', 'approvals']);
    assert.equal(res.data.name, 'Mac Studio');
  });
});

test('tmux stopped returns an empty state', async () => {
  const app = createApp({ token: TOKEN, tmux: async () => { throw new Error('no server'); } });
  await withServers(app, async ({ api }) => {
    const res = await call(api, '/state');
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { agents: [], approvals: [] });
  });
});

test('text and key input use separate send-keys calls', async () => {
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

test('tmux session named pi does not change the fields', async () => {
  const panes = '%3\tpi\t1\ttitolo\t/Users/x/progetto\tclaude\t/dev/ttys004\t0\n';
  const { app } = fixture({ panes });
  await withServers(app, async ({ api }) => {
    const state = await call(api, '/state');
    assert.equal(state.data.agents[0].session, 'pi');
    assert.equal(state.data.agents[0].agent, 'claude');
    assert.equal(state.data.agents[0].cwd, '/Users/x/progetto');
  });
});

test('recognizes a node agent via ps on its own tty', async () => {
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

test('does not recognize a substring as an agent', async () => {
  const panes = '%4\tlavoro\t2\ttitolo\t/tmp\tnode\t/dev/ttys009\t0\n';
  const { app } = fixture({ panes, ps: async () => 'ttys009  node /opt/not-claude-code-extra/cli.js\n' });
  await withServers(app, async ({ api }) => {
    const state = await call(api, '/state');
    assert.deepEqual(state.data.agents, []);
  });
});

test('screen returns at most the last 200 lines', async () => {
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

test('detail uses the command and truncates with the marker', async () => {
  const notification = born();
  let approval;
  const { app } = fixture({ onApproval: (value) => { approval = value; notification.resolve(value); } });
  await withServers(app, async ({ api, hook }) => {
    const hookResult = hookRequest(hook, permissionBody({ tool_input: { command: 'x'.repeat(5000) } }));
    await notification.promise;
    assert.equal(approval.detail.length, 4000);
    assert.ok(approval.detail.endsWith('… [truncated]'));
    const created = approval;
    await call(api, `/approvals/${created.id}`, { method: 'POST', body: { decision: 'allow' } });
    await hookResult;
  });
});

test('metrics combines system and tokens per second from the transcript indicated by hooks', async () => {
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
      assert.deepEqual(data.tokens, [{ pane: '%3', agent: 'claude', tokensPerSecond: 50,
        prefillPerSecond: null, contextUsed: null, contextWindow: null, at: Date.parse('2026-01-01T00:00:02Z') }]);
      assert.equal((await call(api, '/metrics', { token: null })).status, 401);
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('pi Stats validates numbers and replaces pane metrics', async () => {
  const { app } = fixture({ panes: piPane(), readSystem: async () => ({ system: null }) });
  await withServers(app, async ({ api, hook }) => {
    let result = await piHook(hook, {
      hook_event_name: 'Stats', tokensPerSecond: 12.5, prefillPerSecond: 'invalid',
      contextUsed: -1, contextWindow: 1000, at: 1234,
    });
    assert.equal(result.status, 200);
    assert.deepEqual((await call(api, '/metrics')).data.tokens, [{
      pane: '%3', agent: 'pi', tokensPerSecond: 12.5, prefillPerSecond: null,
      contextUsed: null, contextWindow: 1000, at: 1234,
    }]);
    result = await piHook(hook, {
      hook_event_name: 'Stats', tokensPerSecond: 20, prefillPerSecond: 300,
      contextUsed: 500, contextWindow: 2000, at: 2345,
    });
    assert.equal(result.status, 200);
    assert.deepEqual((await call(api, '/metrics')).data.tokens, [{
      pane: '%3', agent: 'pi', tokensPerSecond: 20, prefillPerSecond: 300,
      contextUsed: 500, contextWindow: 2000, at: 2345,
    }]);
  });
});

test('pi accepts only Stats and SessionStart hooks', async () => {
  const { app } = fixture({ panes: piPane(), readSystem: async () => ({ system: null }) });
  await withServers(app, async ({ api, hook }) => {
    for (const event of ['UserPromptSubmit', 'PermissionRequest', 'SessionEnd']) {
      const result = await piHook(hook, { hook_event_name: event });
      assert.equal(result.status, 400, event);
    }
    const stats = await hookRequest(hook, { hook_event_name: 'Stats' });
    assert.equal((await stats).response.status, 400);
    assert.deepEqual((await call(api, '/metrics')).data.tokens, []);
  });
});

test('pi SessionStart clears stats without changing tmux status', async () => {
  const { app } = fixture({ panes: piPane(Date.now()), readSystem: async () => ({ system: null }) });
  await withServers(app, async ({ api, hook }) => {
    await piHook(hook, { hook_event_name: 'Stats', tokensPerSecond: 10, at: 1234 });
    assert.equal((await call(api, '/metrics')).data.tokens.length, 1);
    assert.equal((await call(api, '/state')).data.agents[0].status, 'working');
    const result = await piHook(hook, { hook_event_name: 'SessionStart' });
    assert.equal(result.status, 200);
    assert.deepEqual((await call(api, '/metrics')).data.tokens, []);
    assert.equal((await call(api, '/state')).data.agents[0].status, 'working');
  });
});

test('without hooks state follows tmux window activity', async () => {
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

test('watch notifies after 30 seconds, only once, and starts over', async () => {
  let at = 0, output = paneLine();
  const notices = [];
  const app = createApp({
    token: TOKEN, now: () => at, onDone: (text) => notices.push(text),
    tmux: async () => output, ps: async () => '',
  });
  await app.watch();
  at = 10000; output = paneLine(at); await app.watch();
  assert.deepEqual(notices, []);
  at = 30000; output = paneLine(25000); await app.watch();
  assert.deepEqual(notices, ['An agent has finished']);
  at = 31000; output = paneLine(26000); await app.watch();
  assert.equal(notices.length, 1);
  at = 32000; output = paneLine(at); await app.watch();
  at = 62000; output = paneLine(57000); await app.watch();
  assert.deepEqual(notices, ['An agent has finished', 'An agent has finished']);
});

test('watch preserves the count during waiting', async () => {
  let at = 0, output = paneLine();
  const notices = [], notification = born();
  let approval;
  const app = createApp({
    token: TOKEN, now: () => at, onDone: (text) => notices.push(text),
    onApproval: (value) => { approval = value; notification.resolve(); },
    tmux: async () => output, ps: async () => '',
  });
  await withServers(app, async ({ api, hook }) => {
    await app.watch();
    const pending = hookRequest(hook, permissionBody());
    await notification.promise;
    at = 10000; output = paneLine(at); await app.watch();
    assert.equal(notices.length, 0);
    const allowed = await call(api, `/approvals/${approval.id}`, { method: 'POST', body: { decision: 'allow' } });
    assert.equal(allowed.status, 200);
    await pending;
    at = 30000; output = paneLine(25000); await app.watch();
    assert.deepEqual(notices, ['An agent has finished']);
  });
});

test('watch forgets a disappeared pane without notifying', async () => {
  let at = 0, output = paneLine(), notices = 0;
  const app = createApp({
    token: TOKEN, now: () => at, onDone: () => { notices++; },
    tmux: async () => output, ps: async () => '',
  });
  await app.watch();
  at = 31000; output = ''; await app.watch();
  output = paneLine(); await app.watch();
  assert.equal(notices, 0);
});

test('watch does not propagate onDone errors', async () => {
  let at = 0, output = paneLine();
  const app = createApp({
    token: TOKEN, now: () => at,
    onDone: () => { throw new Error('notifica non disponibile'); },
    tmux: async () => output, ps: async () => '',
  });
  await app.watch();
  at = 30000; output = paneLine(25000);
  await assert.doesNotReject(app.watch());
});

test('GET /folders sorts, deduplicates and ignores broken or missing files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agz-folders-'));
  try {
    const agent = join(root, 'agente'), project = join(root, 'progetto con spazi');
    await Promise.all([mkdir(agent), mkdir(project)]);
    const config = join(root, 'claude.json'), missing = join(root, 'mancante');
    await writeFile(config, JSON.stringify({
      projects: {
        [agent]: { valoreSegreto: 'non leggere' },
        [project]: { altroValore: 'non restituire' },
        [missing]: { valore: 'non restituire' },
      },
      altro: 'non leggere',
    }));
    const { app } = fixture({ panes: paneLine(0, agent), claudeConfigPath: config });
    await withServers(app, async ({ api }) => {
      const first = await call(api, '/folders');
      assert.equal(first.status, 200);
      assert.deepEqual(first.data, { folders: [agent, project] });
      assert.ok(!first.text.includes('non leggere'));
      assert.ok(!first.text.includes('non restituire'));
      await writeFile(config, '{ rotto');
      assert.deepEqual((await call(api, '/folders')).data, { folders: [agent] });
      await rm(config, { force: true });
      assert.deepEqual((await call(api, '/folders')).data, { folders: [agent] });
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('POST /agents validates agent and folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agz-agents-'));
  try {
    const file = join(root, 'file'), missing = join(root, 'mancante');
    await writeFile(file, 'x');
    const { app, calls } = fixture();
    await withServers(app, async ({ api }) => {
      for (const body of [
        { agent: 'sconosciuto', cwd: root },
        { agent: 'claude', cwd: 'relativa' },
        { agent: 'claude', cwd: file },
        { agent: 'claude', cwd: missing },
      ]) {
        const res = await call(api, '/agents', { method: 'POST', body });
        assert.equal(res.status, 400, JSON.stringify(body));
      }
      assert.equal(calls.length, 0);
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('POST /agents passes literal arguments to tmux and handles duplicate names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agz-agents-'));
  try {
    const cwd = join(root, 'cartella $(whoami)');
    await mkdir(cwd);
    const base = 'claude-cartella---whoami-';
    const { app, calls } = fixture({ sessions: [base, `${base}-2`], newPane: '%5\n' });
    await withServers(app, async ({ api }) => {
      const res = await call(api, '/agents', { method: 'POST', body: { agent: 'claude', cwd } });
      assert.equal(res.status, 200);
      assert.deepEqual(res.data, { pane: '%5' });
      assert.deepEqual(calls, [
        ['has-session', '-t', `=${base}`],
        ['has-session', '-t', `=${base}-2`],
        ['has-session', '-t', `=${base}-3`],
        ['new-session', '-d', '-P', '-F', '#{pane_id}', '-s', `${base}-3`, '-c', cwd],
        ['send-keys', '-t', '%5', '-l', '--', 'claude'],
        ['send-keys', '-t', '%5', 'Enter'],
      ]);
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('POST /agents hides internal tmux errors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agz-agents-'));
  try {
    const cwd = join(root, 'progetto');
    await mkdir(cwd);
    const { app } = fixture({ failNewSession: true });
    await withServers(app, async ({ api }) => {
      const res = await call(api, '/agents', { method: 'POST', body: { agent: 'claude', cwd } });
      assert.equal(res.status, 500);
      assert.deepEqual(res.data, { error: 'Unable to start the agent' });
      assert.ok(!res.text.includes('dettagli interni'));
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a Codex hook without a pane is matched by folder, unless ambiguous', async () => {
  const line = (pane, cwd) => `${pane}\tlavoro\t1\tt\t${cwd}\tcodex\t/dev/ttys004\t0\n`;
  const { app } = fixture({ panes: line('%1', '/a') + line('%2', '/b') + line('%3', '/b') });
  await withServers(app, async ({ api, hook }) => {
    for (const cwd of ['/a', '/b']) {
      const res = await fetch(`${hook}/hook?agent=codex`, { method: 'POST',
        body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd }) });
      assert.equal(res.status, 200);
    }
    const state = await (await fetch(`${api}/state`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
    assert.deepEqual(state.agents.map((agent) => agent.status), ['working', 'idle', 'idle']);
  });
});
