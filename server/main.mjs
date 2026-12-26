import { execFile } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { homedir, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from './core.mjs';
import { DONE_TEXT } from './agents.mjs';

const ALLOWED = new net.BlockList();
for (const [subnet, prefix] of [
  ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12],
  ['192.168.0.0', 16], ['100.64.0.0', 10],
]) ALLOWED.addSubnet(subnet, prefix, 'ipv4');

export function isAllowedAddress(address) {
  if (typeof address !== 'string' || !address) return false;
  try {
    return ALLOWED.check(address, address.includes(':') ? 'ipv6' : 'ipv4');
  } catch {
    return false;
  }
}

export function filterConnections(server) {
  server.prependListener('connection', (socket) => {
    if (!isAllowedAddress(socket.remoteAddress)) socket.destroy();
  });
  return server;
}

export function dataHome() {
  return resolve(process.env.AGAIZER_HOME || join(homedir(), '.agaizer'));
}

export async function resolveComputerName(exec = execFile, host = hostname) {
  try {
    const stdout = await new Promise((resolvePromise, reject) => {
      exec('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8' },
        (error, output) => error ? reject(error) : resolvePromise(output));
    });
    const name = String(stdout || '').trim();
    if (name) return name;
  } catch { /* Il nome non deve impedire l'avvio. */ }
  return host();
}

function configuredPort() {
  if (process.env.AGAIZER_PORT === undefined) return 8787;
  const port = Number(process.env.AGAIZER_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('AGAIZER_PORT non valido');
  return port;
}

function openssl(args) {
  return new Promise((resolvePromise, reject) => {
    execFile('/usr/bin/openssl', args, { encoding: 'utf8' }, (error) => {
      if (error) reject(error);
      else resolvePromise();
    });
  });
}

async function createNoClobber(path, data) {
  try {
    await writeFile(path, data, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

async function ensureConfig(home) {
  const path = join(home, 'config.json');
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const config = {
    token: randomBytes(32).toString('base64url'),
    ntfyTopic: `agaizer-${randomBytes(16).toString('hex')}`,
  };
  try {
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    return config;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return JSON.parse(await readFile(path, 'utf8'));
  }
}

async function ensureCertificate(home) {
  const keyPath = join(home, 'key.pem'), certPath = join(home, 'cert.pem');
  try {
    const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
    return { key, cert };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temporary = await mkdtemp(join(home, '.cert-'));
  try {
    const keyTmp = join(temporary, 'key.pem'), certTmp = join(temporary, 'cert.pem');
    await openssl([
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      // Senza curva con nome i client Apple rifiutano il certificato.
      '-pkeyopt', 'ec_param_enc:named_curve',
      '-nodes', '-days', '3650', '-subj', '/CN=agaizer', '-keyout', keyTmp, '-out', certTmp,
    ]);
    const [key, cert] = await Promise.all([readFile(keyTmp), readFile(certTmp)]);
    await createNoClobber(keyPath, key);
    await createNoClobber(certPath, cert);
    const [finalKey, finalCert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
    return { key: finalKey, cert: finalCert };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function ensureData(home = dataHome()) {
  const directory = resolve(home);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const config = await ensureConfig(directory);
  if (typeof config.token !== 'string' || typeof config.ntfyTopic !== 'string') {
    throw new Error('config.json non valida');
  }
  const { key, cert } = await ensureCertificate(directory);
  const configPath = join(directory, 'config.json');
  const keyPath = join(directory, 'key.pem'), certPath = join(directory, 'cert.pem');
  await Promise.all([chmod(configPath, 0o600), chmod(keyPath, 0o600), chmod(certPath, 0o600)]);
  return { home: directory, config, key, cert, configPath, keyPath, certPath };
}

const APPROVAL_NOTICE = 'Un agente aspetta una tua decisione';

export async function notify(topic, text, fetchImpl) {
  try {
    await fetchImpl(`https://ntfy.sh/${topic}`, {
      method: 'POST',
      headers: { Click: 'agaizer://open', 'Content-Type': 'text/plain; charset=utf-8' },
      body: text,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Un avviso non deve mai interrompere il demone.
  }
}

function probeSocket(path) {
  return new Promise((resolvePromise, reject) => {
    const socket = net.connect(path);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('Socket hook non raggiungibile'));
    }, 1000);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolvePromise(true);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') resolvePromise(false);
      else reject(error);
    });
  });
}

async function prepareSocket(path) {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (!info.isSocket()) throw new Error('hook.sock non è un socket');
  if (await probeSocket(path)) throw new Error('hook.sock già in uso');
  try {
    await unlink(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function listen(server, options) {
  return new Promise((resolvePromise, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolvePromise();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(options);
  });
}

function closeServer(server) {
  if (!server.listening) return Promise.resolve();
  server.closeAllConnections();
  return new Promise((resolvePromise) => server.close(resolvePromise));
}

async function removeSocket(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function serve(options = {}) {
  const data = await ensureData(options.home || dataHome());
  const port = options.port ?? configuredPort();
  const socketPath = join(data.home, 'hook.sock');
  const fetchImpl = options.fetch || globalThis.fetch;
  const app = createApp({
    token: data.config.token,
    name: options.name,
    tmux: options.tmux,
    ps: options.ps,
    now: options.now,
    approvalTimeoutMs: options.approvalTimeoutMs,
    claudeConfigPath: options.claudeConfigPath,
    onApproval: () => notify(data.config.ntfyTopic, APPROVAL_NOTICE, fetchImpl),
    onDone: () => notify(data.config.ntfyTopic, DONE_TEXT, fetchImpl),
  });
  const hook = http.createServer(app.hook);
  const api = filterConnections(https.createServer({ key: data.key, cert: data.cert }, app.api));
  let socketCreated = false;
  try {
    await prepareSocket(socketPath);
    await listen(hook, { path: socketPath });
    socketCreated = true;
    await chmod(socketPath, 0o600);
    await listen(api, { host: '0.0.0.0', port });
  } catch (error) {
    await Promise.all([closeServer(api), closeServer(hook)]);
    if (socketCreated) await removeSocket(socketPath).catch(() => {});
    throw error;
  }
  let closed = false, watchPromise = null;
  const watch = () => {
    if (closed || watchPromise) return watchPromise || Promise.resolve();
    watchPromise = app.watch().catch(() => {}).finally(() => { watchPromise = null; });
    return watchPromise;
  };
  const watchTimer = setInterval(watch, options.watchIntervalMs ?? 5000);
  watchTimer.unref?.();
  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(watchTimer);
    const pendingWatch = watchPromise;
    await Promise.all([closeServer(api), closeServer(hook)]);
    if (pendingWatch) await pendingWatch;
    if (socketCreated) await removeSocket(socketPath);
  };
  return { api, hook, port: api.address().port, socketPath, config: data.config, cert: data.cert, close };
}

export function pairingLink(host, config, cert, port = configuredPort()) {
  const fingerprint = new X509Certificate(cert).fingerprint256.replaceAll(':', '').toLowerCase();
  const params = new URLSearchParams({ host, port: String(port), token: config.token, fp: fingerprint });
  return `agaizer://pair?${params}`;
}

export async function main(args = process.argv.slice(2)) {
  const [command, host] = args;
  if (command === 'pair') {
    if (!host) throw new Error('Uso: pair <host>');
    const data = await ensureData();
    console.log(pairingLink(host, data.config, data.cert));
    console.log(`ntfy: ${data.config.ntfyTopic}`);
    return;
  }
  if (command === 'serve') {
    const name = await resolveComputerName();
    const running = await serve({ name });
    const stop = () => running.close().then(() => process.exit(0), () => process.exit(1));
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    return;
  }
  throw new Error('Uso: main.mjs serve|pair <host>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
