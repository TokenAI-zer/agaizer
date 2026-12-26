import assert from 'node:assert/strict';
import test from 'node:test';
import { withHooks, withoutHooks } from './install.mjs';

const S = '/x/.agaizer/app/hook.sh';
const mine = { model: 'm', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook' }] }],
  Stop: [{ hooks: [{ type: 'command', command: 'mio' }] }] } };

test('installing and removing leaves the user\'s hooks intact', () => {
  for (const agent of ['claude', 'codex']) {
    const once = withHooks(mine, S, agent);
    assert.equal(once.hooks.Stop.length, 2);
    assert.deepEqual(withHooks(once, S, agent), once);
    assert.deepEqual(withoutHooks(once, S), mine);
  }
});
