// The browser's stale check must answer exactly as the server's does.
// public/js/stale.js has no DOM access or imports, so it imports into node.
'use strict';

require('./helpers/temp-data-dir');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const server = require('../lib/stale');

const row = (name, version, lastBreaking) => ({ name, version, lastBreaking });
const built = (name, version) => ({ name, version, sha256: 'x' });

const LIST = [row('api', 4, 3), row('schema', 2, 0), { name: 'old', version: 5 }, row('errors', 3, 3)];

const TASKS = {
  'up to date': { contractsUsed: [built('api', 4)] },
  'behind, compatible': { contractsUsed: [built('api', 3)] },
  'behind, breaking': { contractsUsed: [built('api', 2)] },
  pinned: { contractsUsed: [built('api', 1)], uses: [{ name: 'api', version: 1 }] },
  'unpinned use': { contractsUsed: [built('api', 1)], uses: [{ name: 'api', version: null }] },
  'no lastBreaking': { contractsUsed: [built('old', 1)] },
  several: { contractsUsed: [built('api', 1), built('schema', 1), built('errors', 3), built('gone', 1)] },
  'no contractsUsed': {},
  'contractsUsed not an array': { contractsUsed: 'nope' },
  'odd entries': { contractsUsed: [null, {}, built('api', 1)], uses: [null] },
  'no task': null,
};

test('staleEntries matches lib/stale.js for the same fixtures', async () => {
  const { staleEntries } = await import('../public/js/stale.js');
  for (const [label, task] of Object.entries(TASKS)) {
    assert.deepEqual(staleEntries(task, LIST), server.entries(task, LIST), label);
    assert.deepEqual(staleEntries(task, undefined), server.entries(task, undefined), `${label}, no list`);
  }
  // Guards against both sides agreeing on nothing.
  assert.deepEqual(staleEntries(TASKS.several, LIST).map((e) => [e.name, e.breaking]), [['api', true], ['schema', false]]);
});

test('the tooltip says whether a rebuild is needed', async () => {
  const { staleEntries, staleTitle } = await import('../public/js/stale.js');
  const title = (task) => staleTitle(staleEntries(task, [row('api', 3, 3)])[0]);
  assert.equal(
    title({ contractsUsed: [built('api', 1)] }),
    'Built against api v1. v3 is out and breaks it: re-run or send a follow-up to rebuild.',
  );
  assert.match(staleTitle({ name: 'api', builtVersion: 3, latestVersion: 4, breaking: false, pinned: false }),
    /compatible: no rebuild needed/);
  assert.match(title({ contractsUsed: [built('api', 1)], uses: [{ name: 'api', version: 1 }] }),
    /pinned to api v1\..*no rebuild needed/);
});
