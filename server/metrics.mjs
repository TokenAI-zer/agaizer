import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';

const MACMON = '/opt/homebrew/bin/macmon';
const MACMON_ARGS = ['pipe', '-s', '1', '-i', '500'];
const TAIL_LIMIT = 2 * 1024 * 1024;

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

function tokenNumber(value) {
  const number = finite(value);
  return number !== null && number >= 0 ? number : null;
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
  return timeValue(record.timestamp) ?? timeValue(record.message?.timestamp) ?? timeValue(record.payload?.timestamp);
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
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid macmon response');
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
    // Claude also writes rows without a timestamp: they are not needed to measure durations.
    const at = recordTime(value);
    if (at === null) continue;
    const previousTimestamp = records.length ? records[records.length - 1].at : null;
    records.push({ value, at, previousTimestamp });
  }
  return records;
}

function perSecond(amount, durationMs) {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(durationMs) || durationMs <= 0) return null;
  return amount * 1000 / durationMs;
}

function rate(output, start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const value = perSecond(output, end - start);
  return value === null ? null : { tokensPerSecond: value, at: end };
}

function stats(rateValue, extra = {}) {
  return {
    tokensPerSecond: finite(rateValue?.tokensPerSecond),
    prefillPerSecond: finite(extra.prefillPerSecond),
    contextUsed: finite(extra.contextUsed),
    contextWindow: finite(extra.contextWindow),
    at: finite(rateValue?.at ?? extra.at),
  };
}

function usageNumber(usage, ...names) {
  for (const name of names) {
    const value = tokenNumber(usage?.[name]);
    if (value !== null) return value;
  }
  return null;
}

function modelName(message) {
  const model = message?.model;
  if (typeof model === 'string') return model;
  if (model && typeof model === 'object') return String(model.id ?? model.name ?? '');
  return '';
}

function claudeContextWindow(model) {
  const name = String(model || '');
  if (/fable/i.test(name)) return 1_000_000;
  const families = [
    ['opus', (major, minor) => major > 4 || (major === 4 && minor >= 7)],
    ['sonnet', (major) => major >= 5],
    ['haiku', (major, minor) => major > 5 || (major === 5 && minor >= 5)],
  ];
  for (const [family, supported] of families) {
    const match = new RegExp(`${family}[-_](\\d+)(?:[.-](\\d+))?`, 'i').exec(name);
    if (!match) continue;
    const major = Number(match[1]), minor = Number(match[2] ?? 0);
    return supported(major, minor) ? 1_000_000 : null;
  }
  return null;
}

function claudeContext(usage, model) {
  const input = usageNumber(usage, 'input_tokens', 'input');
  const output = usageNumber(usage, 'output_tokens', 'output');
  const cacheCreation = usageNumber(usage, 'cache_creation_input_tokens', 'cache_creation') ?? 0;
  const cacheRead = usageNumber(usage, 'cache_read_input_tokens', 'cache_read') ?? 0;
  return {
    contextUsed: input === null || output === null ? null : input + cacheCreation + cacheRead + output,
    contextWindow: claudeContextWindow(model),
  };
}

function claudeRate(records) {
  const groups = new Map();
  for (let index = 0; index < records.length; index++) {
    const record = records[index], message = record.value.message;
    if (message?.role !== 'assistant' || message.isSidechain || record.value.isSidechain) continue;
    const model = modelName(message) || modelName(record.value);
    if (model.includes('<synthetic>')) continue;
    const usage = message.usage ?? record.value.usage;
    if (!usage || typeof usage !== 'object') continue;
    const id = message.id === undefined || message.id === null ? `line:${index}` : String(message.id);
    if (!groups.has(id)) groups.set(id, { first: index, last: index, usage: {}, model: '' });
    const group = groups.get(id);
    group.last = index;
    group.usage = { ...group.usage, ...usage };
    if (model) group.model = model;
  }

  const candidates = [...groups.values()].sort((a, b) => b.last - a.last);
  let fallback = null;
  for (const group of candidates) {
    const context = claudeContext(group.usage, group.model);
    const output = usageNumber(group.usage, 'output_tokens', 'output');
    const start = group.first > 0 ? records[group.first - 1].at : null;
    const result = rate(output, start, records[group.last].at);
    if (result) {
      return stats(result, context);
    }
    if (!fallback) fallback = stats(null, { ...context, at: records[group.last].at });
  }
  return fallback;
}

function codexUsage(record) {
  const value = record.value;
  if (value.type !== 'token_usage_record' && value.payload?.type !== 'token_usage_record') return null;
  return value.payload && typeof value.payload === 'object' ? value.payload : value;
}

function codexTokenCount(record) {
  const value = record.value;
  if (value.type === 'event_msg' && value.payload?.type === 'token_count') return value.payload;
  if (value.type === 'token_count') return value;
  return null;
}

function codexTaskComplete(record) {
  const value = record.value;
  if (value.type === 'event_msg' && value.payload?.type === 'task_complete') return value.payload;
  if (value.type === 'task_complete') return value;
  return null;
}

function codexTurn(data) {
  return data.turn_id ?? data.root_turn_id ?? null;
}

function codexRate(records) {
  const usages = [], counts = [], completes = [];
  let response = null;
  for (const [index, record] of records.entries()) {
    const usage = codexUsage(record);
    if (usage) {
      response = usage.response_id ?? null;
      usages.push({ record, index, data: usage, turn: codexTurn(usage), response });
    }
    const count = codexTokenCount(record);
    if (count) counts.push({ record, index, data: count, response: count.response_id ?? response });
    const complete = codexTaskComplete(record);
    if (complete) completes.push({ record, index, data: complete, turn: codexTurn(complete) });
  }
  if (!usages.length && !counts.length) return null;

  const last = usages.at(-1) ?? null;
  let previous = null;
  if (last) {
    for (let index = usages.length - 2; index >= 0; index--) {
      const candidate = usages[index];
      if (last.response !== null && candidate.response === last.response) continue;
      previous = candidate;
      break;
    }
  }
  // A token_count belongs to the response immediately before it. The latest
  // one before this usage record is the response boundary; using an older
  // usage record would wrongly include tool execution time.
  const previousCount = last ? counts.filter((count) => count.index < last.index
    && (last.response === null || count.response !== last.response)).at(-1) : null;
  let start = previousCount?.record.at ?? previous?.record.at ?? null;
  if (last && start === null) {
    // With no earlier response boundary, use the first ordinary session record,
    // not a current-response item whose timestamp is almost coincident with usage.
    const firstOrdinary = records.find((record) => !codexUsage(record) && !codexTokenCount(record));
    start = firstOrdinary?.at ?? null;
  }
  const lastUsage = last?.data.usage ?? last?.data;
  const output = usageNumber(lastUsage, 'output_tokens', 'output');
  const decoded = last && start !== null ? rate(output, start, last.record.at) : null;

  const complete = completes.at(-1) ?? null;
  let turnUsages = usages;
  if (complete && complete.turn !== null) turnUsages = usages.filter((usage) => usage.turn === complete.turn);
  const first = turnUsages[0] ?? null;
  const firstUsage = first?.data.usage ?? first?.data;
  const input = usageNumber(firstUsage, 'input_tokens', 'input');
  const cached = usageNumber(firstUsage, 'cached_input_tokens', 'cached_input') ?? 0;
  const uncached = input === null ? null : input - cached;
  const firstTokenMs = finite(complete?.data.time_to_first_token_ms);
  const prefill = uncached !== null && uncached >= 256 && firstTokenMs !== null
    ? perSecond(uncached, firstTokenMs) : null;

  const count = counts.at(-1)?.data;
  const info = count?.info && typeof count.info === 'object' ? count.info : count ?? {};
  return stats(decoded, {
    prefillPerSecond: prefill,
    contextUsed: tokenNumber(info.last_token_usage?.total_tokens),
    contextWindow: tokenNumber(info.model_context_window ?? count?.model_context_window),
    at: last?.record.at ?? counts.at(-1)?.record.at ?? null,
  });
}

export async function lastRate(file, agent) {
  if (agent !== 'claude' && agent !== 'codex') return null;
  if (typeof file !== 'string' || (agent === 'codex' && file.endsWith('.zst'))) return null;
  const text = await readTail(file);
  if (text === null) return null;
  const records = parseRecords(text);
  if (agent === 'claude') return claudeRate(records);
  return codexRate(records);
}
