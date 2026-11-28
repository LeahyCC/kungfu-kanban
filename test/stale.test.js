// A card built against a contract that has since moved on: what counts as
// stale, which cards hear about a breaking version, and that a rebuild clears
// it. Contract lists are fixtures in the shape of GET /api/contracts, with
// `compat` and `lastBreaking` as the contract compatibility rules define them.
// child_process.spawn is stubbed BEFORE lib/runner is required (see
// runner-followup-resume.test.js).
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const cp = require('child_process');

const spawnCalls = [];
cp.spawn = (cmd, args) => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new PassThrough();
  const call = { cmd, args, child, stdin: '' };
  child.stdin.on('data', (d) => (call.stdin += d));
  spawnCalls.push(call);
  child.pid = 99999;
  child.kill = () => {};
  child.unref = () => {};
  return child;
};

require('./helpers/temp-data-dir');

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/store');
store.state.settings.notifyMac = false;
store.state.settings.keepAwake = false;
store.state.settings.maxRunMinutes = 0; // the stub child never closes, so no watchdog

const notifier = require('../lib/notify');
const bus = require('../lib/bus');
const contracts = require('../lib/contracts');
const runner = require('../lib/runner');
const stale = require('../lib/stale');

const notified = [];
notifier.notify = (title, body) => notified.push({ title, body });
const frames = [];
bus.subscribe((msg) => frames.push(msg));

beforeEach(() => {
  store.state.tasks.length = 0;
  notified.length = 0;
  frames.length = 0;
});

const row = (name, version, lastBreaking) => ({ name, version, lastBreaking });
const built = (name, version) => ({ name, version, sha256: 'x' });

test('an up to date card has nothing stale', () => {
  assert.deepEqual(stale.entries({ contractsUsed: [built('api', 3)] }, [row('api', 3, 3)]), []);
});

test('behind a version that only added things is stale but not breaking', () => {
  assert.deepEqual(stale.entries({ contractsUsed: [built('api', 3)] }, [row('api', 4, 3)]), [
    { name: 'api', builtVersion: 3, latestVersion: 4, breaking: false, pinned: false },
  ]);
});

test('behind the last breaking version is breaking, even when later ones only added', () => {
  assert.deepEqual(stale.entries({ contractsUsed: [built('api', 2)] }, [row('api', 4, 3)]), [
    { name: 'api', builtVersion: 2, latestVersion: 4, breaking: true, pinned: false },
  ]);
});

test('a pinned card is behind but never broken; an unpinned use does not count as a pin', () => {
  const task = { contractsUsed: [built('api', 1)], uses: [{ name: 'api', version: 1 }] };
  assert.deepEqual(stale.entries(task, [row('api', 3, 3)]), [
    { name: 'api', builtVersion: 1, latestVersion: 3, breaking: false, pinned: true },
  ]);
  task.uses = [{ name: 'api', version: null }, { name: 'other', version: 1 }];
  const [entry] = stale.entries(task, [row('api', 3, 3)]);
  assert.equal(entry.pinned, false);
  assert.equal(entry.breaking, true);
});

test('a list with no lastBreaking (an older server) reads as nothing broke', () => {
  const [entry] = stale.entries({ contractsUsed: [built('api', 1)] }, [{ name: 'api', version: 5 }]);
  assert.equal(entry.breaking, false);
});

test('several contracts on one card are judged one by one', () => {
  const task = { contractsUsed: [built('api', 1), built('schema', 2), built('errors', 1), built('gone', 1)] };
  const list = [row('api', 2, 2), row('schema', 2, 2), row('errors', 4, 0)];
  assert.deepEqual(stale.entries(task, list).map((e) => [e.name, e.breaking]), [['api', true], ['errors', false]]);
});

test('odd data gives no entries instead of throwing', () => {
  const list = [row('api', 2, 2)];
  for (const task of [null, undefined, {}, { contractsUsed: 'nope' }, { contractsUsed: {} }, { contractsUsed: [null, {}] }]) {
    assert.deepEqual(stale.entries(task, list), []);
  }
  assert.deepEqual(stale.entries({ contractsUsed: [built('api', 1)] }, undefined), []);
  const odd = { contractsUsed: [built('api', 1)], uses: 'nope' };
  assert.equal(stale.entries(odd, list)[0].breaking, true);
});

const breakingV3 = { name: 'api', version: 3, compat: { breaking: true, reason: 'removed key `user.email`' } };
const listV3 = [row('api', 3, 3)];

function card(id, status, extra) {
  const task = { id, title: `Card ${id}`, status, deps: [], contractsUsed: [built('api', 1)], ...extra };
  store.state.tasks.push(task);
  return task;
}

const notesOn = (id) => store.readTranscript(id).map((e) => e.text);

test('announce notes only unshipped cards with a breaking entry, and notifies once', () => {
  card('stale-backlog', 'backlog');
  card('stale-review', 'review');
  card('stale-unmerged', 'done', { openPr: true, prUrl: 'https://example.invalid/pull/1' });
  card('stale-merged', 'done', { openPr: true, prUrl: 'https://example.invalid/pull/2', prMergedAt: '2026-11-27T00:00:00Z' });
  card('stale-done', 'done');
  card('stale-pinned', 'review', { uses: [{ name: 'api', version: 1 }] });
  card('stale-queued', 'queued'); // resolves again at launch
  card('stale-followup-queued', 'queued', { sessionId: 'sess-q', pendingFollowUp: 'more' });
  card('stale-current', 'review', { contractsUsed: [built('api', 3)] });
  card('stale-other', 'review', { contractsUsed: [built('schema', 1)] });

  stale.announce(breakingV3, [...listV3, row('schema', 2, 2)]);

  const want = 'contract api v3 is out and breaks v1, which this card was built against. '
    + 'Re-run it or send a follow-up to rebuild.';
  const told = ['stale-backlog', 'stale-review', 'stale-unmerged'];
  for (const t of store.state.tasks) {
    assert.deepEqual(notesOn(t.id), told.includes(t.id) ? [want] : [], t.id);
  }
  assert.deepEqual(
    frames.filter((f) => f.type === 'output').map((f) => [f.taskId, f.entry.kind, f.entry.text]),
    told.map((id) => [id, 'init', want]),
  );
  assert.equal(notified.length, 1);
  assert.match(notified[0].title, /api v3 breaks 3 cards/);
  for (const id of told) assert.ok(notified[0].body.includes(`Card ${id}`), notified[0].body);
  assert.ok(!notified[0].body.includes('Card stale-done'));
});

test('announce skips a queued card, which resolves its contracts again at launch', () => {
  card('only-queued', 'queued');
  // The card is still behind (its tile says so); it just needs no telling.
  assert.equal(stale.entries(store.state.tasks[0], listV3)[0].breaking, true);
  stale.announce(breakingV3, listV3);
  assert.deepEqual(notesOn('only-queued'), []);
  assert.equal(notified.length, 0);
  assert.equal(frames.length, 0);
});

test('announce says nothing for a compatible version, one with no compat, or no broken cards', () => {
  card('quiet-1', 'review');
  stale.announce({ name: 'api', version: 3, compat: { breaking: false, reason: 'only added 1 line' } }, listV3);
  stale.announce({ name: 'api', version: 3 }, listV3);
  stale.announce({ name: 'api', version: 1, compat: null }, [row('api', 1, 0)]);
  assert.deepEqual(notesOn('quiet-1'), []);

  store.state.tasks.length = 0;
  card('quiet-2', 'done');
  stale.announce(breakingV3, listV3);
  assert.equal(notified.length, 0);
  assert.equal(frames.length, 0);
});

test('a resumed follow-up records the new version, which clears the stale state', async () => {
  contracts.publish({ name: 'rebuild', content: 'GET /a' });
  const task = card('rebuild-1', 'review', {
    prompt: 'build the client', sessionId: 'sess-1', contractsUsed: [], uses: [{ name: 'rebuild', version: null }],
  });
  task.contractsUsed = [built('rebuild', contracts.get('rebuild').contract.version)];
  contracts.publish({ name: 'rebuild', content: 'GET /b' });
  assert.deepEqual(stale.entries(task, contracts.list()), [
    { name: 'rebuild', builtVersion: 1, latestVersion: 2, breaking: true, pinned: false },
  ]);

  const before = spawnCalls.length;
  assert.equal(runner.followUp('rebuild-1', 'rebuild against the new version').queued, true);
  const end = Date.now() + 3000;
  while (spawnCalls.length === before && Date.now() < end) await new Promise((r) => setTimeout(r, 10));

  assert.equal(spawnCalls.length, before + 1);
  assert.ok(spawnCalls[before].args.includes('-r'), 'the same session was resumed');
  assert.equal(task.contractsUsed[0].version, 2);
  assert.deepEqual(stale.entries(task, contracts.list()), []);
});
