import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';

const ALLOWED = new Set(['claude', 'codex', 'opencode', 'pi']);
export const DONE_TEXT = 'Un agente ha finito';

export function createAgentManager({
  tmux, scan, now = () => Date.now(), onDone = () => {},
  claudeConfigPath = join(homedir(), '.claude.json'),
}) {
  const workingSince = new Map();

  async function directory(path) {
    try { return (await stat(path)).isDirectory(); }
    catch { return false; }
  }

  async function validate(agent, cwd) {
    if (!ALLOWED.has(agent)) return 'Agente non valido';
    if (typeof cwd !== 'string' || !isAbsolute(cwd) || !await directory(cwd)) return 'Cartella non valida';
    return null;
  }

  async function projects() {
    try {
      const data = JSON.parse(await readFile(claudeConfigPath, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          !data.projects || typeof data.projects !== 'object' || Array.isArray(data.projects)) return [];
      return Object.keys(data.projects);
    } catch { return []; }
  }

  async function folders() {
    const agents = await scan();
    const candidates = [...new Set(agents.map((agent) => agent.cwd).concat(await projects()))];
    const existing = await Promise.all(candidates.map(async (folder) => {
      if (typeof folder !== 'string' || !folder || !await directory(folder)) return null;
      return folder;
    }));
    return existing.filter(Boolean).slice(0, 50);
  }

  function sessionBase(agent, cwd) {
    return `${agent}-${basename(cwd)}`.replace(/[^A-Za-z0-9_-]/g, '-');
  }

  async function start(agent, cwd) {
    const base = sessionBase(agent, cwd);
    let session = null;
    for (let number = 1; number <= 20; number++) {
      const candidate = number === 1 ? base : `${base}-${number}`;
      // '=' chiede il nome esatto: senza, tmux accetta anche i prefissi.
      try { await tmux(['has-session', '-t', `=${candidate}`]); }
      catch { session = candidate; break; }
    }
    if (!session) throw new Error('Nome sessione non disponibile');
    const output = await tmux(['new-session', '-d', '-P', '-F', '#{pane_id}', '-s', session, '-c', cwd]);
    const value = String(output || '').trim();
    if (!/^%?\d+$/.test(value)) throw new Error('Pane non valido');
    const pane = value.startsWith('%') ? value : `%${value}`;
    await tmux(['send-keys', '-t', pane, '-l', '--', agent]);
    await tmux(['send-keys', '-t', pane, 'Enter']);
    return pane;
  }

  function notifyDone() {
    try {
      const result = onDone(DONE_TEXT);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch { /* Un avviso non deve interrompere la scansione. */ }
  }

  async function watch() {
    const at = Number(now());
    const agents = await scan(at);
    const present = new Set(agents.map((agent) => agent.pane));
    for (const pane of workingSince.keys()) if (!present.has(pane)) workingSince.delete(pane);
    for (const agent of agents) {
      if (agent.status === 'working') {
        if (!workingSince.has(agent.pane)) workingSince.set(agent.pane, at);
      } else if (agent.status === 'idle') {
        const since = workingSince.get(agent.pane);
        if (since === undefined) continue;
        workingSince.delete(agent.pane);
        if (at - since >= 30000) notifyDone();
      }
    }
  }

  return { validate, folders, start, watch };
}
