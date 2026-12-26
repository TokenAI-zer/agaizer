import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { serve } from './main.mjs';

// Node accetta certificati che i client Apple rifiutano: si prova con il curl di sistema.
test('il curl di macOS completa la connessione TLS', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agz-'));
  const running = await serve({ home, port: 0, tmux: async () => '' });
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/curl', ['-sk', '-m', '5', '-o', '/dev/null',
      '-w', '%{http_code}', `https://127.0.0.1:${running.port}/state`]);
    assert.equal(stdout, '401');
  } finally {
    await running.close();
    await rm(home, { recursive: true, force: true });
  }
});
