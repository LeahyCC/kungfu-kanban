// The card badge shows one entry per contract name, at its newest version.
// state.js is browser ESM with no DOM access, so it imports straight into node.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('latestPublished keeps the newest version per name, in first-published order', async () => {
  const { latestPublished } = await import('../public/js/state.js');
  const rec = (name, version) => ({ name, version, sha256: 'x', publishedAt: 't' });
  const task = { published: [rec('api', 1), rec('schema', 1), rec('api', 3), rec('api', 2)] };
  assert.deepEqual(latestPublished(task).map((p) => `${p.name} v${p.version}`), ['api v3', 'schema v1']);
});

test('latestPublished copes with a card that published nothing or has odd data', async () => {
  const { latestPublished } = await import('../public/js/state.js');
  assert.deepEqual(latestPublished({}), []);
  assert.deepEqual(latestPublished(null), []);
  assert.deepEqual(latestPublished({ published: 'nope' }), []);
  assert.deepEqual(latestPublished({ published: [null, { version: 1 }] }), []);
});

const compatVersions = [
  { version: 1, compat: null },
  { version: 2, compat: { breaking: false, reason: 'only added 3 lines' } },
  { version: 3, compat: { breaking: true, reason: 'removed key user.email' } },
];

test('versionOptions labels latest breaking, older compatible and version 1', async () => {
  const { versionOptions } = await import('../public/js/state.js');
  assert.deepEqual(versionOptions(compatVersions, 3), [
    { version: 3, label: 'v3 (latest) · breaking' },
    { version: 2, label: 'v2 · compatible' },
    { version: 1, label: 'v1' },
  ]);
});

test('versionOptions without a versions array gives the plain numbered list', async () => {
  const { versionOptions } = await import('../public/js/state.js');
  for (const missing of [undefined, null]) {
    assert.deepEqual(versionOptions(missing, 3).map((o) => o.label), ['v3 (latest)', 'v2', 'v1']);
  }
});

test('versionOptions copes with the list and the read disagreeing on the latest', async () => {
  const { versionOptions } = await import('../public/js/state.js');
  assert.deepEqual(versionOptions(compatVersions, 4).slice(0, 2).map((o) => o.label), ['v4 (latest)', 'v3 · breaking']);
  assert.equal(versionOptions(compatVersions, 2)[0].label, 'v3 (latest) · breaking');
});

test('verdictLine words breaking and compatible, and says nothing otherwise', async () => {
  const { verdictLine } = await import('../public/js/state.js');
  assert.equal(verdictLine(compatVersions, 3), 'Breaking change from v2: removed key user.email');
  assert.equal(verdictLine(compatVersions, 2), 'Compatible with v1: only added 3 lines');
  assert.equal(verdictLine(compatVersions, 1), '');
  assert.equal(verdictLine(undefined, 3), '');
});

test('a hand marked version says so in the picker and the verdict line, and offers undo', async () => {
  const { versionOptions, verdictLine, compatAction } = await import('../public/js/state.js');
  const versions = [
    ...compatVersions.slice(0, 2),
    { version: 3, compat: { breaking: false, reason: 'marked not breaking by hand', manual: true } },
  ];
  assert.equal(versionOptions(versions, 3)[0].label, 'v3 (latest) · compatible (by hand)');
  assert.equal(verdictLine(versions, 3), 'Compatible with v2: marked not breaking by hand');
  assert.equal(compatAction(versions, 3), 'undo');
});

test('compatAction offers a mark only on a breaking verdict', async () => {
  const { compatAction } = await import('../public/js/state.js');
  assert.equal(compatAction(compatVersions, 3), 'mark');
  assert.equal(compatAction(compatVersions, 2), null);
  assert.equal(compatAction(compatVersions, 1), null);
  assert.equal(compatAction(undefined, 3), null);
});
