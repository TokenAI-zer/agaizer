import { execFile } from 'node:child_process';
import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const MACMON = '/opt/homebrew/bin/macmon';
const MACMON_ARGS = ['pipe', '-s', '1', '-i', '500'];
const TAIL_LIMIT = 2 * 1024 * 1024;
const DEFAULT_PI_ROOT = path.join(homedir(), '.pi', 'agent', 'sessions');

function execRun(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { ...options, encoding: 'utf8' }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function timeValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(text)) {
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function recordTime(record) {
  return timeValue(record.timestamp) ?? timeValue(record.message?.timestamp);
}

function systemFrom(data) {
  const memory = data.memory && typeof data.memory === 'object' ? data.memory : {};
  const temperature = data.temp && typeof data.temp === 'object' ? data.temp : {};
  const fans = Array.isArray(data.fans)
    ? data.fans.map((fan) => finite(fan && typeof fan === 'object' ? fan.rpm : fan))
    : null;
  return {
    cpu: finite(data.cpu_active_ratio),
    gpu: finite(data.gpu_active_ratio),
    ramUsed: finite(memory.ram_usage),
    ramTotal: finite(memory.ram_total),
    swapUsed: finite(memory.swap_usage),
    cpuTemp: finite(temperature.cpu_temp_avg),
    gpuTemp: finite(temperature.gpu_temp_avg),
    fans,
    power: finite(data.sys_power),
  };
}

async function executeSystem(run) {
  try {
    const output = await run(MACMON, MACMON_ARGS, { timeout: 5000, encoding: 'utf8' });
    const data = typeof output === 'string' || Buffer.isBuffer(output) ? JSON.parse(output.toString()) : output;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Risposta macmon non valida');
    return { system: systemFrom(data) };
  } catch {
    return { system: null };
  }
}

let systemExecution = null;

export function readSystem(run = execRun) {
  if (!systemExecution) {
    systemExecution = executeSystem(run).finally(() => {
      systemExecution = null;
    });
  }
  return systemExecution;
}

async function readTail(file) {
  let handle;
  try {
    handle = await open(file, 'r');
    const info = await handle.stat();
    const start = Math.max(0, info.size - TAIL_LIMIT);
    const buffer = Buffer.alloc(info.size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const newline = text.indexOf('\n');
      if (newline < 0) return '';
      text = text.slice(newline + 1);
    }
    return text;
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function parseRecords(text) {
  const records = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let value;
    try { value = JSON.parse(line); } catch { continue; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    // Claude scrive anche righe senza orario: non servono a misurare le durate.
    const at = recordTime(value);
    if (at === null) continue;
    const previousTimestamp = records.length ? records[records.length - 1].at : null;
    records.push({ value, at, previousTimestamp });
  }
  return records;
}

function rate(output, start, end) {
  if (!Number.isFinite(output) || output < 0 || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }
  return { tokensPerSecond: output / ((end - start) / 1000), at: end };
}

function piRate(records) {
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    const message = record.value.message;
    if (message?.role !== 'assistant') continue;
    const output = finite(message.usage?.output);
    if (output === null) continue;
    const result = rate(output, record.previousTimestamp, record.at);
    if (result) return result;
  }
  return null;
}

function claudeRate(records) {
  const groups = new Map();
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    const message = record.value.message;
    if (message?.role !== 'assistant') continue;
    const id = message.id === undefined || message.id === null ? `line:${index}` : String(message.id);
    if (!groups.has(id)) groups.set(id, { first: index, last: index, output: null });
    const group = groups.get(id);
    group.last = index;
    const usage = message.usage ?? record.value.usage;
    const output = finite(usage?.output_tokens) ?? finite(usage?.output);
    if (output !== null) group.output = output;
  }

  const candidates = [...groups.values()].sort((a, b) => b.last - a.last);
  for (const group of candidates) {
    const start = group.first > 0 ? records[group.first - 1].at : null;
    const end = records[group.last].at;
    const result = rate(group.output, start, end);
    if (result) return result;
  }
  return null;
}

export async function lastRate(file, agent) {
  const text = await readTail(file);
  if (text === null) return null;
  const records = parseRecords(text);
  if (agent === 'pi') return piRate(records);
  if (agent === 'claude') return claudeRate(records);
  // Le sessioni Codex osservate sono compresse .jsonl.zst: senza un decoder
  // affidabile non forniamo una stima dei token al secondo.
  return null;
}

function sessionTime(name) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z/.exec(name);
  if (!match) return null;
  return timeValue(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5] || '000'}Z`);
}

function startTime(value) {
  if (value instanceof Date) return timeValue(value.getTime());
  return timeValue(value);
}

export async function piSessionFile(cwd, startedAt, root = DEFAULT_PI_ROOT) {
  const started = startTime(startedAt);
  if (!cwd || started === null) return null;
  const normalized = path.resolve(cwd);
  const replaced = normalized.replaceAll(path.sep, '-');
  const candidates = [path.join(root, `-${replaced}--`), path.join(root, `-${replaced}-`), root];
  let directory = null;
  let entries = null;

  for (const candidate of candidates) {
    try {
      const current = await readdir(candidate, { withFileTypes: true });
      if (current.some((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))) {
        directory = candidate;
        entries = current;
        break;
      }
    } catch { /* directory non presente */ }
  }
  if (!directory) return null;

  const choices = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const file = path.join(directory, entry.name);
    let created = sessionTime(entry.name);
    if (created === null) {
      try {
        const info = await stat(file);
        created = info.birthtimeMs || info.ctimeMs || info.mtimeMs;
      } catch { continue; }
    }
    const distance = Math.abs(created - started);
    if (distance <= 10_000) choices.push({ file, created, distance });
  }
  choices.sort((a, b) => a.distance - b.distance || b.created - a.created || a.file.localeCompare(b.file));
  return choices[0]?.file ?? null;
}
