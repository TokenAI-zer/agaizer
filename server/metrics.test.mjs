import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { lastRate, piSessionFile, readSystem } from './metrics.mjs';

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

test('readSystem mappa macmon e passa comando e timeout', async () => {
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

test('readSystem usa null per campi assenti, errori e JSON non valido', async () => {
  const missing = await readSystem(async () => '{}');
  assert.deepEqual(missing, { system: {
    cpu: null, gpu: null, ramUsed: null, ramTotal: null, swapUsed: null,
    cpuTemp: null, gpuTemp: null, fans: null, power: null,
  } });
  assert.deepEqual(await readSystem(async () => { throw new Error('errore inventato'); }), { system: null });
  assert.deepEqual(await readSystem(async () => 'non JSON'), { system: null });
});

test('readSystem condivide l’esecuzione concurrente', async () => {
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

test('lastRate pi usa la durata dal messaggio precedente e salta le righe non valide', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'pi.jsonl');
  await jsonl(file, [
    { timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user' } },
    { timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', usage: { output: 100 } } },
    '{riga-tagliata',
    { timestamp: '2026-01-01T00:00:04.000Z', message: { role: 'toolResult' } },
    { timestamp: '2026-01-01T00:00:06.000Z', message: {
      role: 'assistant', durationMs: 999999, usage: { output: 300 },
    } },
    '{"timestamp":',
  ]);
  assert.deepEqual(await lastRate(file, 'pi'), {
    tokensPerSecond: 150,
    at: Date.parse('2026-01-01T00:00:06.000Z'),
  });
});

test('lastRate pi non legge oltre gli ultimi 2 MiB', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'pi-large.jsonl');
  const old = [
    { timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user' } },
    { timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', usage: { output: 100 } } },
  ].map((line) => JSON.stringify(line)).join('\n');
  await writeFile(file, `${old}\n${'x'.repeat(2 * 1024 * 1024)}\n{"tagliata"`);
  assert.equal(await lastRate(file, 'pi'), null);
});

test('lastRate claude conta usage una volta e usa il gruppo completo', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'claude.jsonl');
  await jsonl(file, [
    { timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user' } },
    { timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', id: 'A', usage: { output_tokens: 100 } } },
    { timestamp: '2026-01-01T00:00:04.000Z', message: { role: 'assistant', id: 'A', usage: { output_tokens: 100 } } },
    { timestamp: '2026-01-01T00:00:05.000Z', message: { role: 'user' } },
    { timestamp: '2026-01-01T00:00:06.000Z', message: { role: 'assistant', id: 'B', usage: { output_tokens: 300 } } },
    '{riga-invalida',
    { timestamp: '2026-01-01T00:00:08.000Z', message: { role: 'assistant', id: 'B', usage: { output_tokens: 300 } } },
  ]);
  assert.deepEqual(await lastRate(file, 'claude'), {
    tokensPerSecond: 100,
    at: Date.parse('2026-01-01T00:00:08.000Z'),
  });
});

test('lastRate codex e agente sconosciuto restituiscono null', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'session.jsonl');
  await jsonl(file, [{ timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'assistant' } }]);
  assert.equal(await lastRate(file, 'codex'), null);
  assert.equal(await lastRate(file, 'altro'), null);
  assert.equal(await lastRate(path.join(root, 'manca.jsonl'), 'pi'), null);
});

test('piSessionFile sceglie la sessione più vicina all’avvio entro 10 secondi', async (t) => {
  const root = await temporary(t);
  const cwd = '/invented/project';
  const directory = path.join(root, '--invented-project--');
  const other = path.join(root, '--invented-other--');
  await mkdir(directory, { recursive: true });
  await mkdir(other, { recursive: true });
  const near = '2026-01-01T00-00-08-000Z_near.jsonl';
  await jsonl(path.join(directory, '2026-01-01T00-00-00-000Z_old.jsonl'), []);
  await jsonl(path.join(directory, near), []);
  await jsonl(path.join(directory, '2026-01-01T00-00-20-000Z_far.jsonl'), []);
  await jsonl(path.join(other, '2026-01-01T00-00-06-000Z_other.jsonl'), []);
  const started = Date.parse('2026-01-01T00:00:06.000Z');
  assert.equal(await piSessionFile(cwd, started, root), path.join(directory, near));
  assert.equal(await piSessionFile(cwd, started, directory), path.join(directory, near));
  assert.equal(await piSessionFile(cwd, Date.parse('2026-01-02T00:00:00.000Z'), root), null);
  assert.equal(await piSessionFile(cwd, 'data-invalida', root), null);
});
