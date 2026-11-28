// The merge gate: a card built against a contract that has since had a breaking
// change cannot be merged from the board (docs/merge-gate.md). Everything runs
// against the real contract store. gh and claude are always faked: in this
// process by patching prflow before manager and prwatch load, and in the booted
// server by a --require preload.
require('./helpers/temp-data-dir');

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { EventEmitter } = require('events');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

// prwatch takes `run` off prflow when it loads, so this has to come first.
const prflow = require('../lib/prflow');
let prState = { state: 'MERGED', baseRefName: 'main' };
prflow.run = async () => ({ ok: true, out: JSON.stringify(prState), err: '' });

const store = require('../lib/store');
store.state.settings.notifyMac = false;
store.state.settings.keepAwake = false;
store.state.settings.cleanupOnMerge = false;
const contracts = require('../lib/contracts');
const stale = require('../lib/stale');
const runner = require('../lib/runner');
const manager = require('../lib/manager');
const prwatch = require('../lib/prwatch');
runner.pumpQueue = () => {};

const INDEX_FILE = path.join(contracts.CONTRACTS_DIR, 'index.json');
const UNREADABLE = 'Cannot merge: the contracts index could not be read, so this card cannot be checked.';

const entry = (name, builtVersion, latestVersion, extra = {}) => ({
  name, builtVersion, latestVersion, breaking: true, pinned: false, ...extra,
});
const listed = (name, version, lastBreaking) => ({ name, version, lastBreaking });
const used = (...pairs) => pairs.map(([name, version]) => ({ name, version, sha256: 'x' }));

// v2 removes a line, so it breaks anything built on v1.
function publishBreaking(name) {
  contracts.publish({ name, content: 'GET /a\nGET /b\n' });
  contracts.publish({ name, content: 'GET /a\n' });
}

async function withCorruptIndex(fn) {
  const saved = fs.existsSync(INDEX_FILE) ? fs.readFileSync(INDEX_FILE) : null;
  fs.mkdirSync(contracts.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(INDEX_FILE, '{ not json');
  try {
    await fn();
  } finally {
    if (saved) fs.writeFileSync(INDEX_FILE, saved);
    else fs.rmSync(INDEX_FILE);
  }
}

test('mergeBlock keeps only the breaking entries', () => {
  const card = { contractsUsed: used(['api', 1]) };
  assert.deepEqual(stale.mergeBlock(card, [listed('api', 3, 3)]), [entry('api', 1, 3)]);
  assert.deepEqual(stale.mergeBlock(card, [listed('api', 2, 0)]), [], 'compatible');
  assert.deepEqual(stale.mergeBlock({ ...card, uses: [{ name: 'api', version: 1 }] }, [listed('api', 3, 3)]), [], 'pinned');
  assert.deepEqual(stale.mergeBlock(card, [listed('api', 1, 0)]), [], 'up to date');
  assert.deepEqual(stale.mergeBlock({}, [listed('api', 3, 3)]), [], 'built against nothing');
  assert.deepEqual(
    stale.mergeBlock(
      { contractsUsed: used(['api', 1], ['quiet', 1], ['db', 2]) },
      [listed('api', 3, 3), listed('db', 4, 3), listed('quiet', 2, 0)],
    ),
    [entry('api', 1, 3), entry('db', 2, 4)],
  );
});

test('blockReason is one sentence, and empty when nothing blocks', () => {
  assert.equal(stale.blockReason([]), '');
  assert.equal(
    stale.blockReason([entry('api', 1, 3)]),
    'Cannot merge: built against api v1, v3 is out and breaks it. Rebuild the card first.',
  );
  assert.equal(
    stale.blockReason([entry('api', 1, 3), entry('db', 2, 4)]),
    'Cannot merge: built against api v1, v3 is out and breaks it; db v2, v4 is out and breaks it. Rebuild the card first.',
  );
});

test('mergeCheck blocks a card once a real publish removes a line', () => {
  const card = { contractsUsed: used(['checked', 1]) };
  contracts.publish({ name: 'checked', content: 'GET /a\nGET /b\n' });
  assert.deepEqual(stale.mergeCheck(card), { blocked: false, reason: '', stale: [] });
  contracts.publish({ name: 'checked', content: 'GET /a\n' });
  assert.deepEqual(stale.mergeCheck(card), {
    blocked: true,
    reason: 'Cannot merge: built against checked v1, v2 is out and breaks it. Rebuild the card first.',
    stale: [entry('checked', 1, 2)],
  });
});

test('mergeCheck never reads the index for a card built against nothing', async () => {
  const real = contracts.list;
  let reads = 0;
  contracts.list = () => { reads += 1; return real(); };
  try {
    for (const card of [{}, { contractsUsed: [] }, { uses: [{ name: 'api', version: null }] }]) {
      assert.equal(stale.mergeCheck(card).blocked, false);
    }
    assert.equal(reads, 0);
  } finally {
    contracts.list = real;
  }
  await withCorruptIndex(() => {
    assert.deepEqual(stale.mergeCheck({ contractsUsed: [] }), { blocked: false, reason: '', stale: [] });
  });
});

test('mergeCheck blocks a card it cannot check', async () => {
  await withCorruptIndex(() => {
    assert.deepEqual(stale.mergeCheck({ contractsUsed: used(['api', 1]) }), { blocked: true, reason: UNREADABLE, stale: [] });
  });
});

test('the rebuild message names each contract, both versions and the newest breaking reason', () => {
  contracts.publish({ name: 'rebuild', content: 'one\ntwo\nthree\n' });
  contracts.publish({ name: 'rebuild', content: 'one\nthree\n' }); // v2 breaks: "two" went
  contracts.publish({ name: 'rebuild', content: 'one\n' }); // v3 breaks: "three" went
  contracts.publish({ name: 'rebuild', content: 'one\nfour\n' }); // v4 is compatible
  publishBreaking('other');
  const reason = (name, v) => contracts.get(name).versions[v - 1].compat.reason;

  const text = stale.rebuildMessage([entry('rebuild', 1, 4), entry('other', 1, 2)]);
  assert.deepEqual(text.split('\n\n'), [
    `Contract \`rebuild\` moved from v1, which you built against, to v4. The change is breaking: ${reason('rebuild', 3)}.`,
    `Contract \`other\` moved from v1, which you built against, to v2. The change is breaking: ${reason('other', 2)}.`,
    'The current text of each contract is at the end of this message. Update your work on this branch to match it, run the tests, then commit and push to the same branch and the same PR. Do not open a new PR.',
  ]);
  assert.match(reason('rebuild', 3), /three/);
});

test('the rebuild message survives a contract whose text cannot be read', () => {
  assert.match(stale.rebuildMessage([entry('never-published', 1, 2)]), /breaking: the reason could not be read\./);
});

// --- Sensei -----------------------------------------------------------------

const GREEN = { base: 'main', passing: 1, failing: 0, pending: 0 };

test('Sensei merge_pr on a blocked card says why and never merges', async () => {
  publishBreaking('sensei');
  const real = prflow.mergePr;
  let merges = 0;
  prflow.mergePr = async () => { merges += 1; return { ok: true }; };
  const card = {
    id: 'sensei-card', title: 'Blocked', status: 'review', prUrl: 'https://x', prChecks: GREEN,
    contractsUsed: used(['sensei', 1]),
  };
  store.state.tasks.length = 0;
  store.state.tasks.push(card);
  try {
    assert.deepEqual(manager.executeAction({ type: 'merge_pr', taskId: card.id }), {
      ok: true,
      note: 'Cannot merge: built against sensei v1, v2 is out and breaks it. Rebuild the card first. Not merging.',
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(merges, 0);
    assert.equal(card.status, 'review');

    card.contractsUsed = used(['sensei', 2]);
    assert.deepEqual(manager.executeAction({ type: 'merge_pr', taskId: card.id }), { ok: true });
    await new Promise((r) => setImmediate(r));
    assert.equal(merges, 1);
  } finally {
    prflow.mergePr = real;
    store.state.tasks.length = 0;
  }
});

// One Sensei invoke with the CLI faked, returning the board rows from its prompt.
async function snapshotRows(cards) {
  const realSpawn = cp.spawn;
  let prompt = '';
  let cli;
  cp.spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { on() {}, end(text) { prompt = text; } };
    child.kill = () => {};
    child.unref = () => {};
    cli = child;
    return child;
  };
  store.state.settings.manager = { enabled: true };
  store.state.tasks.length = 0;
  store.state.tasks.push(...cards);
  try {
    await manager.invoke('test');
    // Pretty-printed, so the first "]" at the start of a line closes the rows.
    const from = prompt.indexOf('[', prompt.indexOf('Board snapshot (JSON):'));
    return JSON.parse(prompt.slice(from, prompt.indexOf('\n]', from) + 2));
  } finally {
    manager.stopCurrent();
    // Without a close the Sensei stays busy and the next invoke builds no prompt.
    if (cli) cli.emit('close', 0);
    cp.spawn = realSpawn;
    store.state.tasks.length = 0;
  }
}

const boardCard = (id, contractsUsed) => ({ id, title: id, status: 'backlog', contractsUsed });

test('the Sensei snapshot carries staleContracts only on a blocked card', async () => {
  publishBreaking('snapshot');
  const rows = await snapshotRows([
    boardCard('behind', used(['snapshot', 1])),
    boardCard('current', used(['snapshot', 2])),
  ]);
  assert.deepEqual(rows[0].staleContracts, [entry('snapshot', 1, 2)]);
  assert.equal('staleContracts' in rows[1], false);
});

// Counts every contracts.list() in one invoke. The snapshot also reads the index
// once for `uses` (deps.latestVersions), so that one is part of each total.
async function countedSnapshot(cards) {
  const real = contracts.list;
  let reads = 0;
  contracts.list = () => { reads += 1; return real(); };
  try {
    return { rows: await snapshotRows(cards), reads };
  } finally {
    contracts.list = real;
  }
}

test('the Sensei snapshot reads the contracts index once however many cards used one', async () => {
  publishBreaking('shared');
  const USES_READS = 1;

  const none = await countedSnapshot([boardCard('a', undefined), boardCard('b', [])]);
  assert.equal(none.reads - USES_READS, 0);

  const three = await countedSnapshot([
    boardCard('one', used(['shared', 1])),
    boardCard('two', used(['shared', 2])),
    boardCard('three', used(['shared', 1])),
  ]);
  assert.equal(three.reads - USES_READS, 1);
  assert.deepEqual(
    three.rows.map((r) => r.staleContracts),
    [[entry('shared', 1, 2)], undefined, [entry('shared', 1, 2)]],
  );
});

test('the Sensei snapshot still builds when the contracts index is unreadable', async () => {
  await withCorruptIndex(async () => {
    const rows = await snapshotRows([boardCard('lost', used(['shared', 1]))]);
    assert.equal(rows.length, 1);
    assert.equal('staleContracts' in rows[0], false);
  });
});

test('mergeCheck uses a list it is handed and does not read the index', async () => {
  const card = { contractsUsed: used(['api', 1]) };
  await withCorruptIndex(() => {
    assert.deepEqual(stale.mergeCheck(card, [listed('api', 3, 3)]).stale, [entry('api', 1, 3)]);
  });
});

// --- PR watcher -------------------------------------------------------------

const outsideNotes = (id) => store.readTranscript(id).filter((e) => /merged outside the board/.test(e.text));
const watchedCard = (id, contractsUsed) => ({
  id, title: id, status: 'review', prUrl: `https://github.com/x/y/pull/${id}`, contractsUsed,
});

test('PR watcher notes a stale card merged on GitHub once, and says nothing for the rest', async () => {
  publishBreaking('watched');
  const behind = watchedCard('watch-behind', used(['watched', 1]));
  const current = watchedCard('watch-current', used(['watched', 2]));
  const plain = watchedCard('watch-plain', undefined);
  store.state.tasks.length = 0;
  store.state.tasks.push(behind, current, plain);

  await prwatch.sweep();
  await prwatch.sweep();

  assert.deepEqual(outsideNotes(behind.id).map((e) => [e.kind, e.text]), [[
    'pr',
    'PR watch: this PR merged outside the board while the card was built against watched v1, and v2 breaks it. Check the merged code against the current contract.',
  ]]);
  assert.equal(outsideNotes(current.id).length, 0);
  assert.equal(outsideNotes(plain.id).length, 0);
  for (const t of [behind, current, plain]) assert.equal(t.status, 'done');
});

test('PR watcher still ships a merged card when the contracts index is unreadable', async () => {
  const card = watchedCard('watch-unreadable', used(['watched', 1]));
  store.state.tasks.length = 0;
  store.state.tasks.push(card);
  await withCorruptIndex(() => prwatch.sweep());
  assert.equal(card.status, 'done');
  assert.ok(card.prMergedAt);
  assert.equal(outsideNotes(card.id).length, 0);
});

// --- routes -----------------------------------------------------------------

// Runs inside the booted server, before server.js loads, because server.js and
// prflow take execFile off child_process at load time. Every gh and claude call
// is logged and answered here. The fake claude exits cleanly shortly after.
const PRELOAD = `
const cp = require('child_process');
const fs = require('fs');
const { EventEmitter } = require('events');
const log = (call) => fs.appendFileSync(process.env.KFK_STUB_LOG, JSON.stringify(call) + '\\n');
const { execFile, spawn } = cp;
cp.execFile = function (cmd, ...rest) {
  if (cmd !== 'gh') return execFile.call(this, cmd, ...rest);
  log({ cmd, args: rest[0] });
  setImmediate(rest[rest.length - 1], null, '', '');
  return new EventEmitter();
};
cp.spawn = function (cmd, ...rest) {
  if (cmd !== 'claude') return spawn.call(this, cmd, ...rest);
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { on() {}, end(stdin) { log({ cmd, args: rest[0], stdin }); } };
  child.kill = () => {};
  child.unref = () => {};
  setTimeout(() => child.emit('close', 0), 200);
  return child;
};
`;

describe('merge gate routes', () => {
  let dir;
  let server;
  let base;
  let stubLog;

  const calls = () => (fs.existsSync(stubLog)
    ? fs.readFileSync(stubLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : []);
  const ghCalls = (verb) => calls().filter((c) => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === verb);
  const claudeCalls = () => calls().filter((c) => c.cmd === 'claude');
  const post = async (url, body) => {
    const res = await fetch(`${base}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const getCard = async (id) => (await fetch(`${base}/api/tasks/${id}`)).json();

  const BLOCKED = {
    error: 'Cannot merge: built against api v1, v3 is out and breaks it. Rebuild the card first.',
    code: 'stale-contract',
    stale: [entry('api', 1, 3)],
  };

  function boot(env) {
    const port = 20000 + Math.floor(Math.random() * 30000);
    const url = `http://127.0.0.1:${port}`;
    const child = cp.spawn(process.execPath, ['--require', path.join(dir, 'preload.js'), 'server.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KFK_TEST: '1', KFK_TOKEN: '', ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    return (async () => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && child.exitCode === null) {
        try {
          await fetch(`${url}/api/config`);
          return { child, url };
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      child.kill('SIGKILL');
      throw new Error(`test server did not come up: ${stderr.slice(-1000)}`);
    })();
  }

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-gate-server-'));
    const data = path.join(dir, 'data');
    fs.mkdirSync(data);
    stubLog = path.join(dir, 'calls.jsonl');
    fs.writeFileSync(path.join(dir, 'preload.js'), PRELOAD);
    const card = (id, extra) => ({
      id, title: id, prompt: 'build it', status: 'review', cwd: dir, deps: [],
      prUrl: `https://github.com/x/y/pull/${id}`, sessionId: `sess-${id}`,
      uses: [{ name: 'api', version: null }], contractsUsed: used(['api', 1]), ...extra,
    });
    fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify([
      card('behind'),
      card('closing'),
      card('no-session', { sessionId: null }),
      card('plain', { uses: [], contractsUsed: [] }),
    ]));
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
      notifyMac: false, keepAwake: false, maxRunMinutes: 0, prWatchMin: 0,
    }));
    ({ child: server, url: base } = await boot({ KFK_DATA_DIR: data, KFK_STUB_LOG: stubLog }));
    for (const content of ['GET /a\nGET /b\n', 'GET /a\nGET /b\nGET /c\n', 'GET /a\nGET /c\n']) {
      assert.equal((await post('/api/contracts', { name: 'api', content })).status, 200);
    }
  });

  after(async () => {
    if (server && server.exitCode === null) {
      const gone = new Promise((r) => server.once('exit', r));
      server.kill('SIGKILL');
      await gone;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('a blocked merge answers 409 and never calls gh', async () => {
    const res = await post('/api/tasks/behind/pr', { action: 'merge' });
    assert.equal(res.status, 409);
    assert.deepEqual(res.body, BLOCKED);
    assert.equal(ghCalls('merge').length, 0);
    assert.equal((await getCard('behind')).status, 'review');
  });

  test('close is never blocked', async () => {
    assert.equal((await post('/api/tasks/closing/pr', { action: 'close' })).status, 200);
    assert.equal(ghCalls('close').length, 1);
  });

  test('rebuild refuses an unknown card, a card that is not behind and a card with no session', async () => {
    const unknown = await post('/api/tasks/nope/rebuild');
    assert.equal(unknown.status, 404);
    assert.equal(typeof unknown.body.error, 'string');
    assert.deepEqual(await post('/api/tasks/plain/rebuild'), {
      status: 409,
      body: { error: 'Nothing to rebuild: this card is not behind a breaking contract change.' },
    });
    const noSession = await post('/api/tasks/no-session/rebuild');
    assert.equal(noSession.status, 409);
    assert.match(noSession.body.error, /^no session to resume/);
    assert.equal(claudeCalls().length, 0);
  });

  test('rebuild resumes the session with the message, and then the same merge reaches gh', async () => {
    const res = await post('/api/tasks/behind/rebuild');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { queued: true, rebuilt: [{ name: 'api', from: 1, to: 3 }] });

    const deadline = Date.now() + 10_000;
    let card = await getCard('behind');
    while ((card.status !== 'review' || !claudeCalls().length) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
      card = await getCard('behind');
    }
    assert.equal(card.status, 'review', 'the faked run ended');
    assert.equal(card.contractsUsed[0].version, 3);

    const [run] = claudeCalls();
    assert.equal(run.args[run.args.indexOf('-r') + 1], 'sess-behind');
    assert.match(run.stdin, /Contract `api` moved from v1, which you built against, to v3\. The change is breaking: /);
    assert.match(run.stdin, /Do not open a new PR\./);
    assert.match(run.stdin, /Contract `api` v3 \(sha256 /, 'the run appends the current text');

    assert.equal((await post('/api/tasks/behind/pr', { action: 'merge' })).status, 200);
    assert.equal(ghCalls('merge').length, 1);
  });
});
