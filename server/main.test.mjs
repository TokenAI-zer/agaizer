import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureData, isAllowedAddress, notify, pairingLink, resolveComputerName, serve } from './main.mjs';

const HOME_SCRIPT = fileURLToPath(new URL('./hook.sh', import.meta.url));
const MAIN_SCRIPT = fileURLToPath(new URL('./main.mjs', import.meta.url));
const PANE = '%3\tlavoro\t1\ttitolo\t/Users/x/progetto\tclaude\t/dev/ttys004\t0\n';

function paneAt(activity) {
  return `%3\tlavoro\t1\ttitolo\t/Users/x/progetto\tclaude\t/dev/ttys004\t${activity / 1000}\n`;
}
const FIXED_NOTICE = 'An agent is waiting for your decision';

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

async function withHome(fn) {
  const home = await mkdtemp(join(tmpdir(), 'agaizer-w1b-'));
  try {
    return await fn(home);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

async function mode(path) {
  return (await stat(path)).mode & 0o777;
}

function runProcess(command, args, { env = {}, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function httpsRequest(port, path, token) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: '127.0.0.1', port, path, method: 'GET', rejectUnauthorized: false,
      headers: { authorization: `Bearer ${token}` },
    }, (res) => {
      const chunks = [];
      const peer = res.socket.getPeerCertificate();
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString(), peer }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitFor(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('condizione non raggiunta');
}

test('files created only once and permissions', async () => {
  await withHome(async (home) => {
    const first = await ensureData(home);
    const paths = [first.configPath, first.keyPath, first.certPath];
    const before = await Promise.all(paths.map((path) => readFile(path)));
    assert.equal(await mode(home), 0o700);
    for (const path of paths) assert.equal(await mode(path), 0o600);
    assert.equal(Buffer.from(first.config.token, 'base64url').length, 32);
    assert.match(first.config.ntfyTopic, /^agaizer-[0-9a-f]{32}$/);
    const certificate = new X509Certificate(first.cert);
    assert.ok(certificate.subject.includes('CN=agaizer'));
    assert.equal(certificate.publicKey.asymmetricKeyType, 'ec');
    assert.equal(certificate.publicKey.asymmetricKeyDetails.namedCurve, 'prime256v1');
    const second = await ensureData(home);
    assert.deepEqual(second.config, first.config);
    const after = await Promise.all(paths.map((path) => readFile(path)));
    assert.deepEqual(after, before);
  });
});

test('private address filter and mapped IPv4', async () => {
  for (const address of [
    '127.0.0.1', '10.2.3.4', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '100.64.0.1', '100.127.255.255',
    '::ffff:127.0.0.1', '::ffff:10.2.3.4', '::ffff:192.168.1.1',
  ]) assert.equal(isAllowedAddress(address), true, address);
  for (const address of [
    '8.8.8.8', '172.32.0.1', '100.128.0.1', '::1', '::ffff:8.8.8.8', '',
  ]) assert.equal(isAllowedAddress(address), false, address);
});

test('ntfy notification without approval data', async () => {
  let call;
  await notify('agaizer-test', FIXED_NOTICE, async (url, options) => {
    call = { url, options };
    return { ok: true };
  });
  assert.equal(call.url, 'https://ntfy.sh/agaizer-test');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.body, FIXED_NOTICE);
  assert.equal(call.options.headers.Click, 'agaizer://open');
  assert.ok(call.options.signal instanceof AbortSignal);
  const serialized = JSON.stringify(call.options);
  for (const privateData of ['rm -rf', '/Users/', 'progetto']) {
    assert.ok(!serialized.includes(privateData));
  }
  await notify('agaizer-test', FIXED_NOTICE, async () => { throw new Error('rete assente'); });
});

test('finished-work notification uses the required fixed text', async () => {
  let call;
  await notify('agaizer-test', 'An agent has finished', async (url, options) => {
    call = { url, options };
    return { ok: true };
  });
  assert.equal(call.options.body, 'An agent has finished');
  assert.ok(!JSON.stringify(call.options).includes('/Users/'));
});

test('Mac name from scutil with hostname fallback', async () => {
  const calls = [];
  const name = await resolveComputerName((command, args, options, callback) => {
    calls.push({ command, args });
    callback(null, '  Mac Studio\n');
  }, () => 'hostname-fallback');
  assert.equal(name, 'Mac Studio');
  assert.deepEqual(calls, [{ command: '/usr/sbin/scutil', args: ['--get', 'ComputerName'] }]);

  const failed = await resolveComputerName((command, args, options, callback) => {
    callback(new Error('scutil non disponibile'));
  }, () => 'hostname-fallback');
  assert.equal(failed, 'hostname-fallback');

  const empty = await resolveComputerName((command, args, options, callback) => {
    callback(null, ' \n');
  }, () => 'hostname-vuoto');
  assert.equal(empty, 'hostname-vuoto');
});

test('pair and fingerprint match the served certificate', async () => {
  await withHome(async (home) => {
    const running = await serve({
      home, port: 0, tmux: async () => { throw new Error('tmux spento'); },
      fetch: async () => ({ ok: true }),
    });
    try {
      assert.equal(await mode(running.socketPath), 0o600);
      const expected = new X509Certificate(running.cert).fingerprint256.replaceAll(':', '').toLowerCase();
      const response = await httpsRequest(running.port, '/state', running.config.token);
      assert.equal(response.status, 200);
      const actual = new X509Certificate(response.peer.raw).fingerprint256.replaceAll(':', '').toLowerCase();
      assert.equal(actual, expected);
      const link = new URL(pairingLink('192.168.1.20', running.config, running.cert, 8787));
      assert.equal(link.searchParams.get('host'), '192.168.1.20');
      assert.equal(link.searchParams.get('fp'), expected);
      assert.equal(link.searchParams.get('token'), running.config.token);
      const result = await runProcess(process.execPath, [MAIN_SCRIPT, 'pair', '192.168.1.20'], {
        env: { AGAIZER_HOME: home, AGAIZER_PORT: '8787' },
      });
      assert.equal(result.code, 0);
      const lines = result.stdout.trim().split('\n');
      const cliLink = new URL(lines[0]);
      assert.equal(cliLink.searchParams.get('fp'), expected);
      assert.equal(cliLink.searchParams.get('token'), running.config.token);
      assert.ok(lines[1].includes(running.config.ntfyTopic));
    } finally {
      await running.close();
    }
  });
});

test('hook.sh with daemon stopped exits 0 without output', async () => {
  await withHome(async (home) => {
    const result = await runProcess(HOME_SCRIPT, ['claude'], {
      env: { AGAIZER_HOME: home, TMUX_PANE: '%3' },
      input: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }),
    });
    assert.equal(result.code, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });
});

test('hook.sh with daemon running passes stdin and pane', async () => {
  await withHome(async (home) => {
    const socketPath = join(home, 'hook.sock');
    let receivedBody = '', receivedUrl = '';
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      receivedBody = Buffer.concat(chunks).toString();
      receivedUrl = req.url;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    server.listen(socketPath);
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const input = JSON.stringify({ hook_event_name: 'UserPromptSubmit', value: 42 });
      const result = await runProcess(HOME_SCRIPT, ['claude'], {
        env: { AGAIZER_HOME: home, TMUX_PANE: '%3' }, input,
      });
      assert.equal(result.code, 0);
      assert.equal(result.stdout, '{"ok":true}');
      assert.equal(result.stderr, '');
      assert.equal(receivedBody, input);
      assert.ok(receivedUrl.includes('pane=%253'));
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

test('serve sends the finished-work notification from the periodic watch', async () => {
  await withHome(async (home) => {
    let at = 0, output = paneAt(0), scans = 0;
    const notices = [];
    const running = await serve({
      home, port: 0, now: () => at, watchIntervalMs: 20,
      tmux: async (args) => {
        if (args[0] === 'list-panes') { scans++; return output; }
        throw new Error('comando inatteso');
      },
      ps: async () => '',
      fetch: async (url, options) => { notices.push(options.body); return { ok: true }; },
    });
    try {
      await waitFor(() => scans >= 1);
      at = 30000; output = paneAt(25000);
      await waitFor(() => notices.includes('An agent has finished'));
      assert.deepEqual(notices, ['An agent has finished']);
    } finally { await running.close(); }
  });
});

test('serve watch does not overlap and stops with close', async () => {
  await withHome(async (home) => {
    let release, scans = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    const running = await serve({
      home, port: 0, watchIntervalMs: 10,
      tmux: async (args) => {
        if (args[0] !== 'list-panes') throw new Error('comando inatteso');
        scans++;
        if (scans === 1) await gate;
        return '';
      },
    });
    try {
      await waitFor(() => scans >= 1);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(scans, 1);
      release();
      await running.close();
      const stopped = scans;
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(scans, stopped);
    } finally {
      release();
      await running.close();
    }
  });
});

test('SIGTERM to hook.sh script closes curl and removes the request', async () => {
  await withHome(async (home) => {
    const notification = deferred();
    const running = await serve({
      home, port: 0, tmux: async () => PANE,
      fetch: async () => { notification.resolve(); return { ok: true }; },
    });
    let child;
    try {
      child = spawn(HOME_SCRIPT, ['claude'], {
        env: { ...process.env, AGAIZER_HOME: home, TMUX_PANE: '%3' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '', stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      const closed = new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ code, signal }));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({
        hook_event_name: 'PermissionRequest', tool_name: 'Bash',
        tool_input: { command: 'echo ciao' }, cwd: '/Users/x/progetto',
      }));
      await notification.promise;
      const before = await httpsRequest(running.port, '/state', running.config.token);
      assert.equal(JSON.parse(before.body).approvals.length, 1);
      child.kill('SIGTERM');
      const result = await closed;
      assert.equal(result.code, 0);
      assert.equal(stdout, '');
      assert.equal(stderr, '');
      await waitFor(async () => {
        const response = await httpsRequest(running.port, '/state', running.config.token);
        return JSON.parse(response.body).approvals.length === 0;
      });
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await running.close();
    }
  });
});
