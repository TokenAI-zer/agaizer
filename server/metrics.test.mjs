import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { lastRate, readSystem } from './metrics.mjs';

const MACMON = '/opt/homebrew/bin/macmon';
const ARGS = ['pipe', '-s', '1', '-i', '500'];

async function temporary(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'agaizer-metrics-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function jsonl(file, lines) {
  const text = lines.map((line) => typeof line === 'string' ? line : JSON.stringify(line)).join('\n');
  await writeFile(file, `${text}\n`);
}

test('readSystem maps macmon and passes command and timeout', async () => {
  let call;
  const result = await readSystem(async (command, args, options) => {
    call = { command, args, options };
    return JSON.stringify({
      cpu_active_ratio: 0.14,
      gpu_active_ratio: 0.99,
      memory: { ram_usage: 110, ram_total: 200, swap_usage: 30 },
      temp: { cpu_temp_avg: 75.8, gpu_temp_avg: 76.2 },
      fans: [{ rpm: 3458 }, { rpm: null }, { name: 'fan-senza-rpm' }],
      sys_power: 107.8,
    });
  });
  assert.equal(call.command, MACMON);
  assert.deepEqual(call.args, ARGS);
  assert.equal(call.options.timeout, 5000);
  assert.deepEqual(result, { system: {
    cpu: 0.14, gpu: 0.99, ramUsed: 110, ramTotal: 200, swapUsed: 30,
    cpuTemp: 75.8, gpuTemp: 76.2, fans: [3458, null, null], power: 107.8,
  } });
});

test('readSystem uses null for missing fields, errors and invalid JSON', async () => {
  const missing = await readSystem(async () => '{}');
  assert.deepEqual(missing, { system: {
    cpu: null, gpu: null, ramUsed: null, ramTotal: null, swapUsed: null,
    cpuTemp: null, gpuTemp: null, fans: null, power: null,
  } });
  assert.deepEqual(await readSystem(async () => { throw new Error('invented error'); }), { system: null });
  assert.deepEqual(await readSystem(async () => 'not JSON'), { system: null });
});

test('readSystem shares concurrent execution', async () => {
  let calls = 0;
  let resolveFirst;
  const run = () => {
    calls++;
    if (calls === 1) return new Promise((resolve) => { resolveFirst = resolve; });
    return Promise.resolve('{}');
  };
  const first = readSystem(run);
  const second = readSystem(run);
  assert.equal(calls, 1);
  resolveFirst('{}');
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.equal(calls, 1);
  await readSystem(run);
  assert.equal(calls, 2);
});

test('lastRate claude counts usage once and adds context data', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'claude.jsonl');
  const usageA = { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 40 };
  const usageB = { input_tokens: 200, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 300 };
  await jsonl(file, [
    { timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user' } },
    { timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', id: 'A', model: 'claude-opus-4-7', usage: usageA } },
    { timestamp: '2026-01-01T00:00:04.000Z', message: { role: 'assistant', id: 'A', model: 'claude-opus-4-7', usage: usageA } },
    { timestamp: '2026-01-01T00:00:05.000Z', message: { role: 'user' } },
    { timestamp: '2026-01-01T00:00:06.000Z', message: { role: 'assistant', id: 'B', model: 'claude-sonnet-5', usage: usageB } },
    { timestamp: '2026-01-01T00:00:08.000Z', message: { role: 'assistant', id: 'B', model: 'claude-sonnet-5', usage: usageB } },
    { timestamp: '2026-01-01T00:00:09.000Z', message: { role: 'assistant', id: 'C', model: '<synthetic>', usage: { output_tokens: 999 } } },
    { timestamp: '2026-01-01T00:00:10.000Z', message: { role: 'assistant', id: 'D', model: 'claude-haiku-5-5', isSidechain: true, usage: { output_tokens: 999 } } },
  ]);
  assert.deepEqual(await lastRate(file, 'claude'), {
    tokensPerSecond: 100,
    prefillPerSecond: null,
    contextUsed: 550,
    contextWindow: 1_000_000,
    at: Date.parse('2026-01-01T00:00:08.000Z'),
  });
});

test('lastRate claude applies model-specific context windows', async (t) => {
  const root = await temporary(t);
  const cases = [
    ['claude-fable-1', 1_000_000],
    ['claude-opus-4-7', 1_000_000],
    ['claude-opus-4-6', null],
    ['claude-sonnet-5', 1_000_000],
    ['claude-sonnet-4', null],
    ['claude-haiku-5-5', 1_000_000],
    ['claude-haiku-5-4', null],
    ['other-model', null],
  ];
  for (const [index, [model, contextWindow]] of cases.entries()) {
    const file = path.join(root, `claude-${index}.jsonl`);
    await jsonl(file, [
      { timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user' } },
      { timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', id: 'A', model, usage: { input_tokens: 10, output_tokens: 20 } } },
    ]);
    const result = await lastRate(file, 'claude');
    assert.equal(result.contextWindow, contextWindow, model);
    assert.equal(result.contextUsed, 30, model);
    assert.equal(result.prefillPerSecond, null, model);
  }
});

function codexUsage(timestamp, response, output, input = 1000, cached = 100) {
  return {
    timestamp, type: 'token_usage_record',
    payload: { turn_id: 'turn-1', response_id: response, usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } },
  };
}

function codexCount(timestamp, total) {
  return {
    timestamp, type: 'event_msg',
    payload: { type: 'token_count', info: { last_token_usage: { total_tokens: total }, model_context_window: 200_000 } },
  };
}

function codexRows(uncached = 900) {
  return [
    { timestamp: '2026-01-01T00:00:00.000Z', type: 'event_msg', payload: { type: 'task_started' } },
    codexUsage('2026-01-01T00:00:00.900Z', 'response-1', 100, uncached + 100, 100),
    codexCount('2026-01-01T00:00:01.000Z', 1100),
    { timestamp: '2026-01-01T00:00:04.900Z', type: 'event_msg', payload: { type: 'item_completed', item: { type: 'Reasoning' } } },
    codexUsage('2026-01-01T00:00:05.000Z', 'response-2', 200, 1100, 1000),
    codexCount('2026-01-01T00:00:05.100Z', 1300),
    { timestamp: '2026-01-01T00:00:05.200Z', type: 'event_msg', payload: { type: 'task_complete', turn_id: 'turn-1', time_to_first_token_ms: 1000 } },
  ];
}

test('lastRate codex reads plain JSONL usage, prefill and context', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'codex.jsonl');
  await jsonl(file, codexRows());
  assert.deepEqual(await lastRate(file, 'codex'), {
    tokensPerSecond: 50,
    prefillPerSecond: 900,
    contextUsed: 1300,
    contextWindow: 200_000,
    at: Date.parse('2026-01-01T00:00:05.000Z'),
  });
});

test('lastRate codex applies the 256 uncached-token prefill threshold', async (t) => {
  const root = await temporary(t);
  for (const [uncached, expected] of [[255, null], [256, 256]]) {
    const file = path.join(root, `codex-${uncached}.jsonl`);
    await jsonl(file, codexRows(uncached));
    const result = await lastRate(file, 'codex');
    assert.equal(result.prefillPerSecond, expected);
  }
});

test('lastRate codex rejects compressed and unknown inputs', async (t) => {
  const root = await temporary(t);
  const compressed = path.join(root, 'codex.jsonl.zst');
  await writeFile(compressed, 'not a decoder input');
  assert.equal(await lastRate(compressed, 'codex'), null);
  assert.equal(await lastRate(path.join(root, 'missing.jsonl'), 'codex'), null);
  assert.equal(await lastRate(compressed, 'pi'), null);
  assert.equal(await lastRate(compressed, 'unknown'), null);
});
