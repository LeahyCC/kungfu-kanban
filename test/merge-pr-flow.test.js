// prflow.mergePr (the board's merge button and the Sensei's merge_pr) moves a
// card from Review to Done. That move is the merge itself, not anyone
// approving the card, so it must not stamp doneAt: the flow report's done to
// merged time only means something for cards approved before they merged.
//
// execFile is stubbed BEFORE lib/prflow loads (it destructures it at require
// time) so no real `gh` runs.
const cp = require('child_process');

const ghCalls = [];
let mergeFails = false;
cp.execFile = (cmd, args, opts, cb) => {
  if (cmd === 'gh') {
    ghCalls.push(args);
    if (mergeFails && args[1] === 'merge') cb(new Error('exit 1'), '', 'not mergeable');
    else cb(null, args[1] === 'view' ? 'develop\n' : '', '');
  } else cb(new Error(`unexpected ${cmd}`), '', '');
  return { kill() {} };
};

require('./helpers/temp-data-dir');

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/store');
store.state.settings.notifyMac = false;
const prflow = require('../lib/prflow');
const runner = require('../lib/runner');
runner.pumpQueue = () => {};
const errlog = require('../lib/errlog');
const wtcleanup = require('../lib/wtcleanup');

let cleaned = [];
const cleanupStub = async (t, base) => {
  cleaned.push([t.id, base]);
  return { removed: [], problems: [], notes: [] };
};
wtcleanup.cleanupMergedCard = cleanupStub;

beforeEach(() => {
  cleaned = [];
  ghCalls.length = 0;
  mergeFails = false;
  delete store.state.settings.cleanupOnMerge;
  wtcleanup.cleanupMergedCard = cleanupStub;
});

function reviewCard(id, extra = {}) {
  const t = { id, title: 'm', status: 'review', cwd: '/x', prUrl: 'https://github.com/x/y/pull/3', ...extra };
  store.state.tasks.push(t);
  return t;
}

const openErrors = (id) => errlog.list().filter((e) => !e.resolved && e.taskId === id);

test('mergePr: cleans up once, against the base the watcher saw', async () => {
  const t = reviewCard('merge-clean', { prChecks: { base: 'release' }, prBaseBranch: 'other' });
  const res = await prflow.mergePr(t);
  await res.cleanup;
  assert.deepEqual(cleaned, [[t.id, 'release']]);
});

test("mergePr: without watcher checks the card's base branch is used", async () => {
  const t = reviewCard('merge-cardbase', { prBaseBranch: 'next' });
  await (await prflow.mergePr(t)).cleanup;
  assert.deepEqual(cleaned, [[t.id, 'next']]);
  assert.equal(ghCalls.some((a) => a[1] === 'view'), false);
});

test('mergePr: a card with no known base asks gh for it', async () => {
  const t = reviewCard('merge-askbase');
  await (await prflow.mergePr(t)).cleanup;
  assert.deepEqual(cleaned, [[t.id, 'develop']]);
  assert.deepEqual(ghCalls.find((a) => a[1] === 'view').slice(0, 5), ['pr', 'view', t.prUrl, '--json', 'baseRefName']);
});

test('mergePr: does not wait for the cleanup', async () => {
  let finished = false;
  let finish;
  wtcleanup.cleanupMergedCard = () => new Promise((r) => { finish = r; });
  const res = await prflow.mergePr(reviewCard('merge-slow', { prBaseBranch: 'main' }));
  assert.equal(res.ok, true);
  const done = res.cleanup.then(() => { finished = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(finished, false);
  finish({ removed: [], problems: [], notes: [] });
  await done;
});

test('mergePr: cleanupOnMerge=false skips cleanup', async () => {
  store.state.settings.cleanupOnMerge = false;
  const res = await prflow.mergePr(reviewCard('merge-off'));
  await res.cleanup;
  assert.deepEqual(cleaned, []);
});

test("mergePr: resolves the card's open errors", async () => {
  const t = reviewCard('merge-errors');
  errlog.capture('pr-flow', { taskId: t.id, taskTitle: t.title, text: 'boom' });
  assert.equal(openErrors(t.id).length, 1);
  await (await prflow.mergePr(t)).cleanup;
  assert.equal(openErrors(t.id).length, 0);
});

test('mergePr: a cleanup that throws leaves the merge successful', async () => {
  wtcleanup.cleanupMergedCard = async () => { throw new Error('kaboom'); };
  const t = reviewCard('merge-throws');
  const res = await prflow.mergePr(t);
  await res.cleanup;
  assert.equal(res.ok, true);
  assert.equal(t.status, 'done');
});

test('mergePr: a failed merge cleans nothing and resolves nothing', async () => {
  mergeFails = true;
  const t = reviewCard('merge-fail');
  errlog.capture('pr-flow', { taskId: t.id, taskTitle: t.title, text: 'still broken' });
  const res = await prflow.mergePr(t);
  assert.deepEqual(res, { ok: false, error: 'not mergeable' });
  assert.equal(t.status, 'review');
  assert.deepEqual(cleaned, []);
  assert.equal(openErrors(t.id).length, 1);
});

test('mergePr: a card merged straight from Review is done with prMergedAt but no doneAt', async () => {
  const t = { id: 'merge-1', title: 'm', status: 'review', cwd: '/x', prUrl: 'https://github.com/x/y/pull/1' };
  store.state.tasks.push(t);
  const res = await prflow.mergePr(t);
  assert.equal(res.ok, true);
  assert.equal(t.status, 'done');
  assert.ok(t.prMergedAt);
  assert.equal(t.doneAt, undefined);
});

test('mergePr: a card already approved keeps its approval time as doneAt', async () => {
  const t = { id: 'merge-2', title: 'm', status: 'done', doneAt: '2026-10-01T10:00:00.000Z', cwd: '/x', prUrl: 'https://github.com/x/y/pull/2' };
  store.state.tasks.push(t);
  await prflow.mergePr(t);
  assert.equal(t.doneAt, '2026-10-01T10:00:00.000Z');
  assert.ok(t.prMergedAt);
});
