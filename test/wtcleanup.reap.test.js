// End-of-run process reap and the leftover-folder step, with git, processes
// and the filesystem stubbed. Real-git versions live in wtcleanup.git.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
process.env.KFK_DATA_DIR = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'kfk-wtr-'));
const { cleanupMergedCard, reapRun, parseLsof, parseTabbed } = require('../lib/wtcleanup');

const REPO = path.resolve('/tmp/repo');
const WT = path.join(REPO, '.claude', 'worktrees', 'kanban-aaaaaaaa');
const task = { id: 'aaaaaaaa-1111', cwd: REPO };

function harness({ pids = [] } = {}) {
  const killed = [];
  const deps = {
    run: async (cmd, args) => (args[0] === 'rev-parse' ? { ok: true, out: 'deadbeef', err: '' } : { ok: true, out: '', err: '' }),
    findWorktree: async () => ({ path: WT, branch: 'feature/a' }),
    findProcesses: async () => pids,
    kill: (pid) => { killed.push(pid); return true; },
    selfPid: 4242,
    boardDir: path.resolve('/elsewhere'),
  };
  return { killed, deps };
}

// --- leftover folder after a successful remove (Windows, pnpm node_modules) --

test('a folder left behind after git worktree remove is deleted', async () => {
  const h = harness();
  const present = new Set([WT]);
  let removed = null;
  h.deps.exists = (p) => present.has(p);
  h.deps.rm = (p) => { removed = p; present.delete(p); };
  const r = await cleanupMergedCard(task, 'main', h.deps);
  assert.equal(removed, WT);
  assert.ok(r.removed.includes(`leftover folder ${WT}`));
  assert.deepEqual(r.problems, []);
});

test('a leftover folder that will not delete is reported', async () => {
  const h = harness();
  h.deps.exists = (p) => p === WT;
  h.deps.rm = () => { throw new Error('EBUSY: resource busy or locked'); };
  const r = await cleanupMergedCard(task, 'main', h.deps);
  assert.ok(r.problems.some((p) => /could not be deleted: EBUSY/.test(p)));
});

test('a leftover folder that still holds .git is never deleted', async () => {
  const h = harness();
  let rmCalled = false;
  h.deps.exists = (p) => p === WT || p === path.join(WT, '.git');
  h.deps.rm = () => { rmCalled = true; };
  const r = await cleanupMergedCard(task, 'main', h.deps);
  assert.equal(rmCalled, false);
  assert.ok(r.problems.some((p) => /still holds a \.git entry/.test(p)));
});

// --- git worktree remove fails (Windows: "Filename too long") ---------------
// Six merged carzilly cards kept their folders on 2026-12-04. git had already
// dropped the worktree from its list, then gave up on a long node_modules path.

const TOO_LONG = `error: failed to delete '${WT}': Filename too long`;

function failingRemove(h, { listedAfter }) {
  const calls = [];
  let lookups = 0;
  h.deps.run = async (cmd, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'worktree' && args[1] === 'remove') return { ok: false, out: '', err: TOO_LONG };
    if (args[0] === 'rev-parse') return { ok: true, out: 'deadbeef', err: '' };
    return { ok: true, out: '', err: '' };
  };
  // First lookup finds the worktree; the one after the failed remove decides.
  h.deps.findWorktree = async () => (lookups++ === 0 || listedAfter ? { path: WT, branch: 'feature/a' } : null);
  return calls;
}

test('a failed remove that git has let go of: the board deletes the folder and the branches', async () => {
  const h = harness();
  const calls = failingRemove(h, { listedAfter: false });
  // git left its .git file behind; that must not stop the delete here.
  const present = new Set([WT, path.join(WT, '.git')]);
  let removed = null;
  h.deps.exists = (p) => present.has(p);
  h.deps.rm = (p) => { removed = p; present.clear(); };
  const r = await cleanupMergedCard(task, 'main', h.deps);
  assert.equal(removed, WT);
  assert.deepEqual(r.problems, []);
  assert.ok(r.removed.includes(`worktree ${WT}`));
  assert.ok(r.notes.some((n) => /Filename too long.*the board deleted it/.test(n)));
  assert.ok(calls.includes('branch -D feature/a'));
  assert.ok(calls.includes('push origin --delete feature/a'));
});

test('a failed remove that git still lists: nothing is deleted', async () => {
  const h = harness();
  const calls = failingRemove(h, { listedAfter: true });
  let rmCalled = false;
  h.deps.exists = (p) => p === WT;
  h.deps.rm = () => { rmCalled = true; };
  const r = await cleanupMergedCard(task, 'main', h.deps);
  assert.equal(rmCalled, false);
  assert.ok(r.problems.some((p) => /git worktree remove failed: .*Filename too long/.test(p)));
  assert.ok(!calls.includes('branch -D feature/a'));
});

test('a failed remove whose folder will not delete either is reported with git\'s reason', async () => {
  const h = harness();
  failingRemove(h, { listedAfter: false });
  h.deps.exists = (p) => p === WT;
  h.deps.rm = () => { throw new Error('EPERM: operation not permitted'); };
  const r = await cleanupMergedCard(task, 'main', h.deps);
  assert.ok(r.problems.some((p) => /could not be deleted: EPERM/.test(p)));
  assert.ok(r.problems.some((p) => /git worktree remove failed: .*Filename too long/.test(p)));
  assert.ok(!r.removed.includes(`worktree ${WT}`));
});

// --- end-of-run reap: dev servers an agent left running ---------------------

test('reapRun: kills what runs in the worktree, names it, spares the board', async () => {
  const h = harness({ pids: [{ pid: 31, name: 'node.exe' }, { pid: 4242, name: 'node.exe' }] });
  const r = await reapRun({ ...task, worktree: true }, h.deps);
  assert.deepEqual(h.killed, [31]);
  assert.deepEqual(r.notes, ['killed process 31 (node.exe) running in the worktree']);
});

test('reapRun: a non-worktree card is never reaped (its cwd is the user\'s checkout)', async () => {
  const h = harness();
  let looked = false;
  h.deps.findProcesses = async () => { looked = true; return [31]; };
  await reapRun({ ...task, worktree: false }, h.deps);
  assert.equal(looked, false);
  assert.deepEqual(h.killed, []);
});

test('reapRun: an open board terminal in the worktree keeps its processes', async () => {
  const h = harness({ pids: [31] });
  h.deps.terminals = [{ cwd: path.join(WT, 'src'), exited: false }];
  const r = await reapRun({ ...task, worktree: true }, h.deps);
  assert.deepEqual(h.killed, []);
  assert.ok(r.notes.some((n) => /terminal is open/.test(n)));
});

test('reapRun: never the main checkout', async () => {
  const h = harness({ pids: [31] });
  h.deps.findWorktree = async () => ({ path: REPO, branch: 'main' });
  await reapRun({ ...task, worktree: true }, h.deps);
  assert.deepEqual(h.killed, []);
});

test('reapRun: a crashing finder is reported, not thrown', async () => {
  const h = harness();
  h.deps.findProcesses = async () => { throw new Error('boom'); };
  const r = await reapRun({ ...task, worktree: true }, h.deps);
  assert.ok(r.problems.some((p) => /crashed: boom/.test(p)));
});

test('process list parsers', () => {
  assert.deepEqual(parseTabbed('12\tnode.exe\r\n34\tcmd.exe\r\n\r\n'), [{ pid: 12, name: 'node.exe' }, { pid: 34, name: 'cmd.exe' }]);
  assert.deepEqual(parseLsof('p12\ncnode\np34\ncnext-server\n'), [{ pid: 12, name: 'node' }, { pid: 34, name: 'next-server' }]);
  assert.deepEqual(parseLsof(''), []);
});
