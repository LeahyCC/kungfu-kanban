// One queue pump reads the contracts index once, however many queued cards wait
// on `uses:`. Only the `claude` spawn is faked, so no agent runs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const cp = require('child_process');

const realSpawn = cp.spawn;
const claudeSpawns = [];
cp.spawn = (cmd, args, opts) => {
  if (cmd !== 'claude') return realSpawn(cmd, args, opts);
  claudeSpawns.push(args);
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { on() {}, write() {}, end() {} };
  child.pid = 99997;
  child.kill = () => {};
  child.unref = () => {};
  return child;
};

require('./helpers/temp-data-dir');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const store = require('../lib/store');
store.state.settings.notifyMac = false;
store.state.settings.keepAwake = false;
store.state.settings.maxRunMinutes = 0; // no watchdog timer holding the process open
store.state.settings.maxConcurrent = 4;

const contracts = require('../lib/contracts');
const { pumpQueue } = require('../lib/runner');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-pump-index-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const card = (id, name) => ({
  id, title: id, cwd: TMP, status: 'queued', deps: [],
  prompt: 'build against the contract', uses: [{ name, version: null }],
});

// Counted at the file, so a read through any contracts function shows up.
function countIndexReads(fn) {
  const index = path.join(contracts.CONTRACTS_DIR, 'index.json');
  const realRead = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (file, ...rest) => {
    if (file === index) reads++;
    return realRead(file, ...rest);
  };
  try {
    fn();
  } finally {
    fs.readFileSync = realRead;
  }
  return reads;
}

test('one pump reads the contracts index once for many waiting cards', () => {
  const waiting = [1, 2, 3, 4, 5].map((n) => card(`waiting-${n}`, `missing-${n}`));
  store.state.tasks.push(...waiting);

  assert.equal(countIndexReads(pumpQueue), 1);
  assert.deepEqual(waiting.map((t) => t.status), Array(5).fill('queued'));
});

test('the pump still launches a card whose contract exists', async () => {
  contracts.publish({ name: 'pump-api', content: 'GET /things' });
  const ready = card('ready', 'pump-api');
  store.state.tasks.push(ready);

  pumpQueue();
  assert.equal(ready.status, 'running');
  assert.ok(store.state.tasks.filter((t) => t !== ready).every((t) => t.status === 'queued'));

  // The launch goes through the (faked) claude spawn after its pre-launch step.
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(claudeSpawns.length, 1);
});
