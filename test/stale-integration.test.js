// The stale check against the real contract store: compat and lastBreaking come
// from lib/contracts.js and lib/compat.js, with no fixtures. Only the
// notification and the worktree lookup are stubbed.
require('./helpers/temp-data-dir');

const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/store');
const notifier = require('../lib/notify');
const contracts = require('../lib/contracts');
const stale = require('../lib/stale');
const publish = require('../lib/publish');
const prflow = require('../lib/prflow');
const errlog = require('../lib/errlog');

const notified = [];
notifier.notify = (title, body) => notified.push({ title, body });

// publishTask only needs a folder to read from; publish.test.js covers real git.
const worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-stale-wt-'));
prflow.findWorktree = async () => ({ path: worktree });
after(() => fs.rmSync(worktree, { recursive: true, force: true }));

const notesOn = (id) => store.readTranscript(id).map((e) => e.text);

const V1 = 'GET /a\nGET /b\n';
const V2 = 'GET /a\nGET /b\nGET /c\n';
const V3 = 'GET /a\nGET /c\n';

test('a real publish: added lines are quiet, a removed line breaks, a CRLF copy is nothing', async () => {
  const first = contracts.publish({ name: 'api', content: V1 });
  const card = {
    id: 'built-on-v1', title: 'Client card', status: 'review', deps: [],
    contractsUsed: [{ name: 'api', version: 1, sha256: first.contract.sha256 }],
  };
  store.state.tasks.push(card);

  const second = contracts.publish({ name: 'api', content: V2 });
  assert.equal(second.created, true);
  stale.announce(second.contract, contracts.list());
  assert.deepEqual(stale.entries(card, contracts.list()), [
    { name: 'api', builtVersion: 1, latestVersion: 2, breaking: false, pinned: false },
  ]);
  assert.deepEqual(notesOn(card.id), []);
  assert.equal(notified.length, 0);

  const third = contracts.publish({ name: 'api', content: V3 });
  assert.equal(third.created, true);
  assert.deepEqual(stale.entries(card, contracts.list()), [
    { name: 'api', builtVersion: 1, latestVersion: 3, breaking: true, pinned: false },
  ]);
  stale.announce(third.contract, contracts.list());
  assert.equal(notesOn(card.id).length, 1);
  assert.match(notesOn(card.id)[0], /contract api v3 is out and breaks v1/);
  assert.equal(notified.length, 1);

  const crlf = V3.replace(/\n/g, '\r\n');
  const again = contracts.publish({ name: 'api', content: crlf });
  assert.equal(again.created, false);
  assert.equal(again.contract.version, 3);
  // And through a card's publish, which is where the board decides to announce.
  fs.writeFileSync(path.join(worktree, 'api.txt'), crlf);
  const result = await publish.publishTask({ id: 'publisher-crlf', title: 'Publisher', publishes: [{ name: 'api', path: 'api.txt' }] });
  assert.deepEqual(result.published, []);
  assert.deepEqual(result.unchanged, [{ name: 'api', version: 3 }]);
  assert.equal(notesOn(card.id).length, 1);
  assert.equal(notified.length, 1);
});

test('marking the breaking version by hand clears a card, and undo flags it again', () => {
  const first = contracts.publish({ name: 'marked', content: V1 });
  contracts.publish({ name: 'marked', content: V3 });
  const card = { contractsUsed: [{ name: 'marked', version: 1, sha256: first.contract.sha256 }] };
  const breaking = () => stale.entries(card, contracts.list()).map((e) => e.breaking);
  assert.deepEqual(breaking(), [true]);
  contracts.markNotBreaking('marked', 2);
  assert.deepEqual(breaking(), [false]);
  contracts.clearOverride('marked', 2);
  assert.deepEqual(breaking(), [true]);
});

test('a stale check that throws does not turn a published file into a failed publish', async () => {
  fs.writeFileSync(path.join(worktree, 'one.txt'), 'one');
  fs.writeFileSync(path.join(worktree, 'two.txt'), 'two');
  const task = {
    id: 'publisher-boom', title: 'Publisher',
    publishes: [{ name: 'boom-one', path: 'one.txt' }, { name: 'boom-two', path: 'two.txt' }],
  };
  const real = stale.announce;
  stale.announce = () => { throw new Error('boom'); };
  let result;
  try {
    result = await publish.publishTask(task);
  } finally {
    stale.announce = real;
  }
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.published.map((p) => p.name), ['boom-one', 'boom-two']);
  assert.deepEqual(task.published, result.published);
  assert.ok(!store.readTranscript(task.id).some((e) => e.kind === 'error'));
  assert.ok(!errlog.list().some((e) => e.kind === 'publish' && e.taskId === task.id));
  const logged = errlog.list().filter((e) => /stale card check failed/.test(e.text));
  assert.deepEqual(logged.map((e) => [e.kind, e.text]).sort(), [
    ['server', 'stale card check failed for contract boom-one v1: boom'],
    ['server', 'stale card check failed for contract boom-two v1: boom'],
  ]);
});
