import { execFile } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { lastRate, readSystem } from './metrics.mjs';
import { createAgentManager } from './agents.mjs';

const BODY_LIMIT = 64 * 1024, HOOK_BODY_LIMIT = 4 * 1024 * 1024;
const DETAIL_LIMIT = 4000, TRUNCATED = '… [truncated]';
const KEYS = new Set(['Enter', 'Escape', 'Up', 'Down', 'Tab', 'C-c']);
const HOOK_AGENTS = new Set(['claude', 'codex', 'pi']);
const STAT_FIELDS = ['tokensPerSecond', 'prefillPerSecond', 'contextUsed', 'contextWindow', 'at'];
const PANES_FORMAT = '#{pane_id}\t#{session_name}\t#{window_index}\t#{pane_title}\t#{pane_current_path}\t#{pane_current_command}\t#{pane_tty}\t#{window_activity}';
// shortcut: tmux measures activity per window, not per pane; with multiple agents in the same window, compare the screens.
const ACTIVE_MS = 5000;
const EXECUTABLES = new Map([
  ['claude', 'claude'], ['claude-code', 'claude'], ['claude_code', 'claude'],
  ['codex', 'codex'], ['codex-cli', 'codex'], ['opencode', 'opencode'],
  ['opencode-ai', 'opencode'], ['pi', 'pi'], ['pi-coding-agent', 'pi'],
]);

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

function run(command, args) {
  return new Promise((resolve, reject) => execFile(command, args, { encoding: 'utf8' },
    (error, stdout) => error ? reject(error) : resolve(stdout)));
}

function sendJson(res, statusCode, value) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
function sendEmpty(res, statusCode = 200) {
  if (res.writableEnded || res.destroyed) return;
  res.statusCode = statusCode;
  res.end();
}
const sendError = (res, statusCode, message) => sendJson(res, statusCode, { error: message });

function authorized(req, token) {
  const value = req.headers.authorization;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return false;
  const expected = createHash('sha256').update(String(token ?? '')).digest();
  const received = createHash('sha256').update(value.slice(7)).digest();
  return timingSafeEqual(expected, received);
}

async function readJson(req, limit = BODY_LIMIT) {
  const length = Number(req.headers['content-length']);
  if (Number.isFinite(length) && length > limit) throw new HttpError(413, 'Body exceeds the limit');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Body exceeds the limit');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON'); }
}

function urlFor(req) {
  try { return new URL(req.url, 'http://localhost'); }
  catch { throw new HttpError(400, 'Invalid URL'); }
}
function decoded(value) {
  try { return decodeURIComponent(value); }
  catch { throw new HttpError(400, 'Invalid ID'); }
}
function paneId(value, hook = false) {
  const id = hook ? value.replace(/^%/, '') : decoded(value);
  if (!/^\d+$/.test(id)) throw new HttpError(400, 'Invalid pane ID');
  return `%${id}`;
}
function statNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function words(value) {
  const result = [];
  let word = '', quote = null, escaped = false;
  for (const char of String(value)) {
    if (escaped) { word += char; escaped = false; }
    else if (char === '\\' && quote !== "'") escaped = true;
    else if (quote) { if (char === quote) quote = null; else word += char; }
    else if (char === '"' || char === "'") quote = char;
    else if (/\s/.test(char)) { if (word) { result.push(word); word = ''; } }
    else word += char;
  }
  if (word) result.push(word);
  return result;
}

const programName = (value) => String(value).trim().replaceAll('\\', '/').split('/').pop().toLowerCase();
function agentForExecutable(value) {
  return EXECUTABLES.get(programName(words(value)[0] || value)) || null;
}
function isNode(value) {
  const name = programName(value);
  return name === 'node' || name === 'nodejs' || /^node-?v?\d+(?:\.\d+)*$/.test(name) || /^v?\d+(?:\.\d+)*$/.test(name);
}
function agentInCommand(value) {
  const parts = words(value);
  if (!parts.length) return null;
  const direct = agentForExecutable(parts[0]);
  if (direct) return direct;
  if (!isNode(parts[0])) return null;
  for (const part of parts.slice(1)) for (const segment of part.replaceAll('\\', '/').split('/')) {
    const agent = EXECUTABLES.get(segment.toLowerCase().replace(/\.(?:js|mjs|cjs|ts)$/, ''));
    if (agent) return agent;
  }
  return null;
}
const ttyName = (value) => String(value || '').trim().replace(/^\/dev\//, '');
function agentInProcesses(output, tty) {
  const wanted = ttyName(tty);
  if (!wanted) return null;
  for (const line of String(output || '').split(/\r?\n/)) {
    const match = /^\s*(\S+)\s+(.+)$/.exec(line);
    if (match && ttyName(match[1]) === wanted) {
      const agent = agentInCommand(match[2]);
      if (agent) return agent;
    }
  }
  return null;
}

function parsePane(line) {
  const f = line.split('\t');
  if (f.length !== 8 || !/^%?\d+$/.test(f[0])) return null;
  return { pane: `%${f[0].replace(/^%/, '')}`, session: f[1], window: f[2], title: f[3], cwd: f[4], command: f[5], tty: f[6], activity: Number(f[7]) * 1000 };
}
function lastLines(value) {
  const text = String(value || ''), trailing = text.endsWith('\n'), lines = text.split(/\r?\n/);
  if (trailing) lines.pop();
  return lines.slice(-200).join('\n') + (trailing ? '\n' : '');
}
function detailFor(toolInput) {
  let detail;
  if (toolInput && typeof toolInput === 'object' && Object.hasOwn(toolInput, 'command')) detail = String(toolInput.command);
  else {
    try { detail = toolInput === undefined ? '' : JSON.stringify(toolInput); }
    catch { detail = String(toolInput); }
    if (detail === undefined) detail = String(toolInput);
  }
  return detail.length <= DETAIL_LIMIT ? detail : detail.slice(0, DETAIL_LIMIT - TRUNCATED.length) + TRUNCATED;
}

export function createApp(options = {}) {
  const { token, name, now = () => Date.now(), onApproval = () => {}, approvalTimeoutMs = 600000 } = options;
  const tmux = options.tmux || ((args) => run('tmux', args));
  const ps = options.ps || ((args) => run('ps', args));
  const pending = new Map(), concluded = new Set(), concludedOrder = [], statuses = new Map();
  const transcripts = new Map(), piStats = new Map();

  function remember(id) {
    if (concluded.has(id)) return;
    concluded.add(id); concludedOrder.push(id);
    if (concludedOrder.length > 1000) concluded.delete(concludedOrder.shift());
  }
  function conclude(record) {
    if (record.settled) return false;
    record.settled = true;
    clearTimeout(record.timer);
    if (record.cleanup) record.cleanup();
    const id = record.approval.id;
    pending.delete(id); remember(id);
    record.approval = record.req = record.res = record.cleanup = null;
    record.timer = null;
    return true;
  }
  const approvals = () => [...pending.values()].map((record) => ({ ...record.approval }));

  async function scan(at = Date.now()) {
    let panes = [];
    try {
      const output = await tmux(['list-panes', '-a', '-F', PANES_FORMAT]);
      panes = String(output || '').split(/\r?\n/).filter(Boolean).map(parsePane).filter(Boolean);
    } catch { return []; }
    const needsPs = panes.some((pane) => isNode(words(pane.command)[0]) && !agentInCommand(pane.command));
    let processes = '';
    if (needsPs) {
      try { processes = await ps(['-axo', 'tty=,command=']); } catch { processes = ''; }
    }
    const waitingPanes = new Set([...pending.values()].map((record) => record.approval.pane));
    const agents = [];
    for (const pane of panes) {
      let agent = agentInCommand(pane.command);
      if (!agent && isNode(words(pane.command)[0])) agent = agentInProcesses(processes, pane.tty);
      if (!agent) continue;
      agents.push({ pane: pane.pane, session: pane.session, window: pane.window, title: pane.title, cwd: pane.cwd,
        agent, status: waitingPanes.has(pane.pane) ? 'waiting' : statuses.get(pane.pane) || (at - pane.activity < ACTIVE_MS ? 'working' : 'idle'), tty: pane.tty });
    }
    return agents;
  }
  const agentsApi = createAgentManager({ tmux, scan, now, onDone: options.onDone,
    claudeConfigPath: options.claudeConfigPath });
  async function state() {
    const agents = (await scan()).map(({ tty, ...agent }) => agent);
    return { name, agents, approvals: approvals() };
  }

  async function metrics() {
    const tokenRate = async (agent) => {
      try {
        const file = transcripts.get(agent.pane);
        const rate = agent.agent === 'pi'
          ? piStats.get(agent.pane)
          : file ? await lastRate(file, agent.agent) : null;
        return rate ? { pane: agent.pane, agent: agent.agent, ...rate } : null;
      } catch { return null; }
    };
    const [{ system }, tokens] = await Promise.all([
      (options.readSystem ?? readSystem)(), scan().then((agents) => Promise.all(agents.map(tokenRate)))]);
    return { system, tokens: tokens.filter(Boolean) };
  }

  function permissionRequest(req, res, body, agent, pane) {
    const id = randomUUID(), created = Number(now());
    const approval = { id, pane, agent, tool: String(body.tool_name ?? ''), detail: detailFor(body.tool_input),
      cwd: String(body.cwd ?? ''), createdAt: Number.isFinite(created) ? created : Date.now() };
    const record = { approval, req, res, settled: false, timer: null, cleanup: null };
    pending.set(id, record);
    const listeners = [];
    const listen = (target, event, listener) => { target.on(event, listener); listeners.push([target, event, listener]); };
    record.cleanup = () => {
      for (const [target, event, listener] of listeners) target.off(event, listener);
      listeners.length = 0;
    };
    const closed = () => conclude(record);
    listen(res, 'close', closed); listen(req, 'aborted', closed);
    record.timer = setTimeout(() => {
      const hookRes = record.res;
      if (conclude(record)) sendEmpty(hookRes);
    }, Math.max(0, Number(approvalTimeoutMs) || 0));
    record.timer.unref?.();
    try {
      const result = onApproval({ ...approval });
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch { /* The notification does not block the request. */ }
  }

  async function handleHook(req, res) {
    const url = urlFor(req);
    if (req.method !== 'POST' || url.pathname !== '/hook') { sendError(res, 404, 'Not found'); return; }
    const agent = url.searchParams.get('agent');
    if (!HOOK_AGENTS.has(agent)) throw new HttpError(400, 'Invalid agent');
    const value = url.searchParams.get('pane');
    let pane = value ? paneId(value, true) : null;
    const body = await readJson(req, HOOK_BODY_LIMIT);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid JSON body');
    const event = body.hook_event_name;
    if (agent === 'pi' && event !== 'Stats' && event !== 'SessionStart') throw new HttpError(400, 'Invalid pi event');
    if (event === 'Stats' && agent !== 'pi') throw new HttpError(400, 'Invalid Stats agent');
    if (agent === 'pi' && !pane) throw new HttpError(400, 'Invalid pane ID');
    if (agent === 'pi') {
      if (event === 'SessionStart') piStats.delete(pane);
      else {
        const value = {};
        for (const key of STAT_FIELDS) value[key] = statNumber(body[key]);
        piStats.set(pane, value);
      }
      sendEmpty(res);
      return;
    }
    // Codex runs hooks from a shared background server that does not know the tmux pane.
    // shortcut: with several Codex agents in the same folder the pane stays unknown; matching them needs the session id.
    if (agent === 'codex' && !pane) {
      const matches = (await scan()).filter((item) => item.agent === 'codex' && item.cwd === body.cwd);
      if (matches.length === 1) pane = matches[0].pane;
    }
    if (pane && typeof body.transcript_path === 'string') transcripts.set(pane, body.transcript_path);
    if (event === 'PermissionRequest') { permissionRequest(req, res, body, agent, pane); return; }
    if (pane) {
      if (event === 'UserPromptSubmit') statuses.set(pane, 'working');
      else if (event === 'Stop' || event === 'SessionStart') statuses.set(pane, 'idle');
      else if (event === 'SessionEnd') { statuses.delete(pane); transcripts.delete(pane); }
    }
    sendEmpty(res);
  }

  async function handleApi(req, res) {
    if (!authorized(req, token)) { sendError(res, 401, 'Unauthorized'); return; }
    const url = urlFor(req), method = req.method;
    if (method === 'GET' && url.pathname === '/state') { sendJson(res, 200, await state()); return; }
    if (method === 'GET' && url.pathname === '/metrics') { sendJson(res, 200, await metrics()); return; }
    if (method === 'GET' && url.pathname === '/folders') {
      sendJson(res, 200, { folders: await agentsApi.folders() }); return;
    }
    if (method === 'POST' && url.pathname === '/agents') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendError(res, 400, 'Invalid JSON body'); return;
      }
      const invalid = await agentsApi.validate(body.agent, body.cwd);
      if (invalid) { sendError(res, 400, invalid); return; }
      try {
        sendJson(res, 200, { pane: await agentsApi.start(body.agent, body.cwd) });
      } catch { sendError(res, 500, 'Unable to start the agent'); }
      return;
    }
    if (method === 'GET') {
      const match = /^\/panes\/([^/]+)\/screen$/.exec(url.pathname);
      if (match) {
        const pane = paneId(match[1]);
        try {
          const output = await tmux(['capture-pane', '-p', '-t', pane, '-S', '-200']);
          sendJson(res, 200, { text: lastLines(output) });
        } catch { sendError(res, 404, 'Pane unavailable'); }
        return;
      }
    }
    if (method === 'POST') {
      const inputMatch = /^\/panes\/([^/]+)\/input$/.exec(url.pathname);
      if (inputMatch) {
        const pane = paneId(inputMatch[1]), body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid JSON body');
        let command;
        if (typeof body.text === 'string' && body.key === undefined) {
          if (body.enter !== undefined && typeof body.enter !== 'boolean') throw new HttpError(400, 'Invalid enter value');
          command = { text: body.text, enter: body.enter === true };
        } else if (typeof body.key === 'string' && body.text === undefined) {
          if (!KEYS.has(body.key)) throw new HttpError(400, 'Key not allowed');
          command = { key: body.key };
        } else throw new HttpError(400, 'Invalid input');
        const current = await state();
        if (!current.agents.some((agent) => agent.pane === pane)) { sendError(res, 404, 'Pane not present'); return; }
        if (command.text !== undefined) {
          await tmux(['send-keys', '-t', pane, '-l', '--', command.text]);
          if (command.enter) await tmux(['send-keys', '-t', pane, 'Enter']);
        } else await tmux(['send-keys', '-t', pane, command.key]);
        sendJson(res, 200, { ok: true }); return;
      }
      const approvalMatch = /^\/approvals\/([^/]+)$/.exec(url.pathname);
      if (approvalMatch) {
        const id = decoded(approvalMatch[1]), body = await readJson(req);
        if (!body || typeof body !== 'object' || !['allow', 'deny'].includes(body.decision)) throw new HttpError(400, 'Invalid decision');
        const record = pending.get(id);
        if (!record) {
          sendError(res, concluded.has(id) ? 409 : 404, concluded.has(id) ? 'Request already decided or expired' : 'Request not found');
          return;
        }
        const hookRes = record.res;
        conclude(record);
        sendJson(hookRes, 200, { hookSpecificOutput: { hookEventName: 'PermissionRequest',
          decision: body.decision === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied from the phone' } } });
        sendJson(res, 200, { ok: true }); return;
      }
    }
    sendError(res, 404, 'Not found');
  }

  function wrap(handler) {
    return async (req, res) => {
      try { await handler(req, res); }
      catch (error) {
        const status = error instanceof HttpError ? error.statusCode : 500;
        sendError(res, status, error instanceof HttpError ? error.message : 'Internal error');
      }
    };
  }
  return { api: wrap(handleApi), hook: wrap(handleHook), watch: agentsApi.watch };
}
