// Boots the REAL server.js as a child process and exercises the HTTP
// contract end to end. Isolation: PORT is a random ephemeral port (retried
// on clash), HOST is loopback-only, and KFK_DATA_DIR points every spawned
// server at its own fresh os.tmpdir() directory — never this checkout's
// data/, which other test files in this same `node --test` run (spawned as
// their own concurrent processes) read and write directly in-process.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { parseSchedule, scheduleDue } = require('../lib/schedule');

const ROOT = path.join(__dirname, '..');
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const TEST_TOKEN = 'kfk-integration-test-token';

function mkTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-test-'));
}

// One boot attempt on a random high port. Resolves { ok: true, child, base }
// once the server answers any HTTP response, or { ok: false, detail } for a
// retry-worthy failure (port clash, slow readiness). A genuine crash (bad
// require, uncaught exception) rejects immediately with the full stderr
// instead of burning through retries on a cause retrying can't fix — boot
// failures must be loud, not silently retried into a "cancelled" test.
function tryBoot(env) {
  return new Promise((resolve, reject) => {
    const port = 20000 + Math.floor(Math.random() * 30000);
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      // KFK_TEST skips boot-time skill auto-install — this checkout's absolute
      // paths + random test port must never overwrite ~/.claude/skills/kungfu-todo.
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KFK_TEST: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    let settled = false;
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      if (/EADDRINUSE/.test(stderr)) return resolve({ ok: false, detail: 'port already in use' });
      reject(new Error(`test server exited before it came up (code ${code}, signal ${signal}):\n${stderr.slice(-1000)}`));
    });

    const deadline = Date.now() + 15_000;
    (async function poll() {
      while (!settled && Date.now() < deadline) {
        try {
          await fetch(`${base}/api/config`);
          settled = true;
          return resolve({ ok: true, child, base });
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        resolve({ ok: false, detail: `server never answered ${base} within 15s` });
      }
    })();
  });
}

async function bootServer(env = {}) {
  let lastDetail = 'unknown';
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await tryBoot(env);
    if (result.ok) return result;
    lastDetail = result.detail;
  }
  throw new Error(`could not boot test server after 5 attempts — last failure: ${lastDetail}`);
}

function killChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode) return resolve();
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM');
  });
}

async function postJson(base, path_, body) {
  return fetch(`${base}${path_}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
}
async function patchJson(base, path_, body) {
  return fetch(`${base}${path_}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) });
}
async function putJson(base, path_, body) {
  return fetch(`${base}${path_}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(body) });
}

// --- lib/schedule (no server needed) ----------------------------------------

describe('lib/schedule', () => {
  test('parseSchedule — daily HH:MM', () => {
    assert.deepEqual(parseSchedule('9:30'), { kind: 'daily', time: '09:30', lastFired: null });
  });

  test('parseSchedule — interval hours ("6h")', () => {
    assert.deepEqual(parseSchedule('6h'), { kind: 'interval', hours: 6, lastFired: null });
    assert.deepEqual(parseSchedule('1.5'), { kind: 'interval', hours: 1.5, lastFired: null });
  });

  test('parseSchedule — invalid shapes return null', () => {
    assert.equal(parseSchedule('25:00'), null);
    assert.equal(parseSchedule('12:60'), null);
    assert.equal(parseSchedule('not a schedule'), null);
    assert.equal(parseSchedule('0h'), null);
    assert.equal(parseSchedule(''), null);
    assert.equal(parseSchedule(null), null);
    assert.equal(parseSchedule({}), null);
  });

  test('parseSchedule — an already-normalized object passes through idempotently', () => {
    const obj = { kind: 'daily', time: '10:00', lastFired: '2026-01-01T00:00:00.000Z' };
    assert.deepEqual(parseSchedule(obj), obj);
  });

  test('scheduleDue — daily: due once past the target time, once per day', () => {
    const now = new Date('2026-07-20T15:00:00');
    assert.equal(scheduleDue({ schedule: { kind: 'daily', time: '16:00', lastFired: null } }, now), false);
    assert.equal(scheduleDue({ schedule: { kind: 'daily', time: '09:00', lastFired: null } }, now), true);
    assert.equal(
      scheduleDue({ schedule: { kind: 'daily', time: '09:00', lastFired: new Date('2026-07-20T09:00:01').toISOString() } }, now),
      false
    );
    assert.equal(
      scheduleDue({ schedule: { kind: 'daily', time: '09:00', lastFired: new Date('2026-07-19T09:00:01').toISOString() } }, now),
      true
    );
  });

  test('scheduleDue — interval: due once enough hours have elapsed', () => {
    const now = new Date('2026-07-20T15:00:00');
    assert.equal(
      scheduleDue({ createdAt: new Date('2026-07-20T14:00:00').toISOString(), schedule: { kind: 'interval', hours: 6, lastFired: null } }, now),
      false
    );
    assert.equal(
      scheduleDue({ createdAt: new Date('2026-07-20T08:00:00').toISOString(), schedule: { kind: 'interval', hours: 6, lastFired: null } }, now),
      true
    );
  });

  test('scheduleDue — no schedule, or an unknown kind, is never due', () => {
    assert.equal(scheduleDue({ schedule: null }, new Date()), false);
    assert.equal(scheduleDue({ schedule: { kind: 'weekly' } }, new Date()), false);
  });
});

// --- HTTP contract, unauthenticated board -----------------------------------

describe('HTTP contract (no auth gate)', () => {
  let child, base, dataDir;

  before(async () => {
    dataDir = mkTempDataDir();
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
    // The Sensei ships off, so a fresh data dir already has it off and this is
    // belt and braces: it pins the state these tests need, so a POST
    // /api/tasks below can never fan out into a real `claude -p` invocation
    // if the default ever moves again.
    await putJson(base, '/api/manager/config', { enabled: false });
  });

  after(async () => {
    await killChild(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('GET /api/config — 200 with the expected shape', async () => {
    const res = await fetch(`${base}/api/config`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.models));
    assert.ok(Array.isArray(body.efforts));
    assert.ok(Array.isArray(body.permissionModes));
    assert.ok(Array.isArray(body.skills));
    assert.ok(Array.isArray(body.agents));
    assert.ok(Array.isArray(body.repos));
    assert.equal(typeof body.settings, 'object');
    assert.equal(typeof body.cooldownUntil, 'number');
    assert.equal(typeof body.modelBlocks, 'object');
    assert.equal(body.authGate, false);
  });

  test('POST /api/tasks — coerces an overlong title and an invalid priority', async () => {
    const longTitle = 'x'.repeat(250);
    const res = await postJson(base, '/api/tasks', { title: longTitle, priority: 'urgent' });
    assert.equal(res.status, 200);
    const task = await res.json();
    assert.equal(task.title, longTitle.slice(0, 200));
    assert.equal(task.priority, 0);
    assert.equal(task.status, 'backlog');
  });

  test('PATCH /api/tasks/:id — status cannot be set directly to running or stopping', async () => {
    const created = await (await postJson(base, '/api/tasks', { title: 'patch target' })).json();
    for (const status of ['running', 'stopping']) {
      const res = await patchJson(base, `/api/tasks/${created.id}`, { status });
      assert.equal(res.status, 400);
    }
  });

  test('PATCH /api/tasks/:id — status moves stamp queuedAt / doneAt, and a drag back counts a send-back', async () => {
    const created = await (await postJson(base, '/api/tasks', { title: 'flow target' })).json();
    assert.equal(created.queuedAt, undefined);
    const done = await (await patchJson(base, `/api/tasks/${created.id}`, { status: 'done' })).json();
    assert.ok(done.doneAt);
    assert.equal(done.sendBacks, undefined, 'backlog to done is not a send-back');
    const back = await (await patchJson(base, `/api/tasks/${created.id}`, { status: 'queued' })).json();
    assert.ok(back.queuedAt);
    assert.equal(back.sendBacks, 1);
    // A PATCH that leaves the status alone must not re-stamp it.
    const same = await (await patchJson(base, `/api/tasks/${created.id}`, { title: 'renamed' })).json();
    assert.equal(same.queuedAt, back.queuedAt);
    assert.equal(same.sendBacks, 1);
  });

  test('POST /api/tasks/:id/followup — a refused follow-up (no session) counts nothing', async () => {
    const created = await (await postJson(base, '/api/tasks', { title: 'follow-up target' })).json();
    // No session yet, so the route refuses and nothing is counted.
    const refused = await postJson(base, `/api/tasks/${created.id}/followup`, { message: 'more' });
    assert.equal(refused.status, 409);
    const after = await (await fetch(`${base}/api/tasks/${created.id}`)).json();
    assert.equal(after.followUps, undefined);
  });

  test('PATCH /api/tasks/:id — a dependency cycle is rejected', async () => {
    const a = await (await postJson(base, '/api/tasks', { title: 'A' })).json();
    const b = await (await postJson(base, '/api/tasks', { title: 'B' })).json();
    const first = await patchJson(base, `/api/tasks/${b.id}`, { deps: [a.id] });
    assert.equal(first.status, 200);
    const second = await patchJson(base, `/api/tasks/${a.id}`, { deps: [b.id] });
    assert.equal(second.status, 400);
    const body = await second.json();
    assert.match(body.error, /cycle/);
  });

  test('POST and PATCH /api/tasks — uses is validated and stored normalised', async () => {
    const bad = await postJson(base, '/api/tasks', { title: 'u', uses: ['Bad Name'] });
    assert.equal(bad.status, 400);
    const created = await (await postJson(base, '/api/tasks', { title: 'u', uses: ['api', 'api@2', 'api'] })).json();
    assert.deepEqual(created.uses, [{ name: 'api', version: null }, { name: 'api', version: 2 }]);
    const plain = await (await postJson(base, '/api/tasks', { title: 'plain' })).json();
    assert.deepEqual(plain.uses, []);

    const patchBad = await patchJson(base, `/api/tasks/${created.id}`, { uses: [{ name: 'api', version: 0 }] });
    assert.equal(patchBad.status, 400);
    const kept = await (await fetch(`${base}/api/tasks/${created.id}`)).json();
    assert.deepEqual(kept.uses, created.uses, 'a rejected PATCH changes nothing');
    const patched = await (await patchJson(base, `/api/tasks/${created.id}`, { uses: [{ name: 'schema', version: 3 }] })).json();
    assert.deepEqual(patched.uses, [{ name: 'schema', version: 3 }]);
  });

  test('PATCH /api/tasks/:id — an overlong title is re-sliced to 200 chars', async () => {
    const created = await (await postJson(base, '/api/tasks', { title: 'short' })).json();
    const res = await patchJson(base, `/api/tasks/${created.id}`, { title: 'y'.repeat(300) });
    assert.equal(res.status, 200);
    const task = await res.json();
    assert.equal(task.title.length, 200);
  });

  test('POST and PATCH /api/tasks: mcp is a plain boolean, off unless asked for', async () => {
    const plain = await (await postJson(base, '/api/tasks', { title: 'no connectors' })).json();
    assert.equal(plain.mcp, false);
    const on = await (await postJson(base, '/api/tasks', { title: 'connectors', mcp: true })).json();
    assert.equal(on.mcp, true);
    const off = await (await patchJson(base, `/api/tasks/${on.id}`, { mcp: 0 })).json();
    assert.equal(off.mcp, false);
    const back = await (await patchJson(base, `/api/tasks/${plain.id}`, { mcp: 'yes' })).json();
    assert.equal(back.mcp, true);
  });

  test('PATCH /api/tasks/:id — permissionBlocked is acknowledge-only: null clears, a value cannot set it', async () => {
    const created = await (await postJson(base, '/api/tasks', { title: 'blocked target' })).json();
    // attempting to SET a block from the outside is ignored
    const set = await (await patchJson(base, `/api/tasks/${created.id}`, { permissionBlocked: ['Bash rm -rf /'] })).json();
    assert.ok(!set.permissionBlocked);
    // clearing (the attention popup's Reject-all dismiss) succeeds
    const cleared = await (await patchJson(base, `/api/tasks/${created.id}`, { permissionBlocked: null })).json();
    assert.equal(cleared.permissionBlocked, null);
  });

  test('GET /api/tasks/:id/transcript — a traversal-shaped id is 404', async () => {
    const res = await fetch(`${base}/api/tasks/${encodeURIComponent('../../etc/passwd')}/transcript`);
    assert.equal(res.status, 404);
  });

  test('POST /api/tasks/:id/stop — 409 on an idle card', async () => {
    const created = await (await postJson(base, '/api/tasks', { title: 'idle card' })).json();
    const res = await fetch(`${base}/api/tasks/${created.id}/stop`, { method: 'POST' });
    assert.equal(res.status, 409);
  });

  test('PUT /api/settings — maxConcurrent out of range is ignored', async () => {
    const baseline = await (await putJson(base, '/api/settings', { maxConcurrent: 3 })).json();
    assert.equal(baseline.maxConcurrent, 3);
    const tooHigh = await (await putJson(base, '/api/settings', { maxConcurrent: 99 })).json();
    assert.equal(tooHigh.maxConcurrent, 3);
    const tooLow = await (await putJson(base, '/api/settings', { maxConcurrent: 0 })).json();
    assert.equal(tooLow.maxConcurrent, 3);
  });

  test('PUT /api/settings — maxRunMinutes bounds are enforced', async () => {
    const baseline = await (await putJson(base, '/api/settings', { maxRunMinutes: 45 })).json();
    assert.equal(baseline.maxRunMinutes, 45);
    const negative = await (await putJson(base, '/api/settings', { maxRunMinutes: -1 })).json();
    assert.equal(negative.maxRunMinutes, 45);
    const tooHigh = await (await putJson(base, '/api/settings', { maxRunMinutes: 1441 })).json();
    assert.equal(tooHigh.maxRunMinutes, 45);
  });

  test('PUT /api/settings: worktreeRoot takes an absolute path, refuses a relative one, empty clears', async () => {
    const abs = path.join(os.tmpdir(), 'kfk-wt-root');
    const set = await (await putJson(base, '/api/settings', { worktreeRoot: abs })).json();
    assert.equal(set.worktreeRoot, abs);
    const bad = await putJson(base, '/api/settings', { worktreeRoot: 'relative/dir', maxConcurrent: 5 });
    assert.equal(bad.status, 400);
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfg.settings.worktreeRoot, abs, 'a refused path changes nothing');
    assert.notEqual(cfg.settings.maxConcurrent, 5, 'nor anything else in the same request');
    const cleared = await (await putJson(base, '/api/settings', { worktreeRoot: '' })).json();
    assert.equal(cleared.worktreeRoot, undefined);
  });

  test('PUT /api/settings — prFooter is a plain boolean toggle', async () => {
    const off = await (await putJson(base, '/api/settings', { prFooter: false })).json();
    assert.equal(off.prFooter, false);
    const on = await (await putJson(base, '/api/settings', { prFooter: true })).json();
    assert.equal(on.prFooter, true);
    const ignored = await (await putJson(base, '/api/settings', { prFooter: 'nope' })).json();
    assert.equal(ignored.prFooter, true); // non-boolean is ignored, previous value sticks
  });

  test('PUT /api/manager/config — invalid enum values are ignored', async () => {
    const baseline = await (await putJson(base, '/api/manager/config', { model: 'sonnet', autonomy: 'semi' })).json();
    assert.equal(baseline.model, 'sonnet');
    assert.equal(baseline.autonomy, 'semi');
    const rejected = await (await putJson(base, '/api/manager/config', { model: 'not-a-model', autonomy: 'yolo' })).json();
    assert.equal(rejected.model, 'sonnet');
    assert.equal(rejected.autonomy, 'semi');
  });
});

// --- Auth gate ---------------------------------------------------------------

describe('auth gate', () => {
  let child, base, dataDir;

  before(async () => {
    dataDir = mkTempDataDir();
    fs.writeFileSync(path.join(dataDir, 'auth-token'), TEST_TOKEN);
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
  });

  after(async () => {
    await killChild(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('no Authorization header — 401 on /api/*', async () => {
    const res = await fetch(`${base}/api/tasks`);
    assert.equal(res.status, 401);
  });

  test('wrong bearer token — 401', async () => {
    const res = await fetch(`${base}/api/tasks`, { headers: { Authorization: 'Bearer nope' } });
    assert.equal(res.status, 401);
  });

  test('correct bearer token — 200', async () => {
    const res = await fetch(`${base}/api/tasks`, { headers: { Authorization: `Bearer ${TEST_TOKEN}` } });
    assert.equal(res.status, 200);
  });

  test('/login — 200 without auth', async () => {
    const res = await fetch(`${base}/login`);
    assert.equal(res.status, 200);
  });
});

describe('archive browser', () => {
  let child, base, dataDir;
  const A = {
    id: 'aaaaaaaa-1111-2222-3333-444444444444',
    title: 'older archived card',
    prompt: 'do the old thing',
    resultText: 'did the old thing',
    acceptanceCriteria: 'it is done',
    cwd: '/Users/x/repos/alpha',
    status: 'done',
    finishedAt: '2026-07-01T12:00:00.000Z',
    stats: { outputTokens: 1000, inputTokens: 200 },
  };
  const B = {
    id: 'bbbbbbbb-1111-2222-3333-444444444444',
    title: 'newer archived card',
    prompt: 'do the new thing',
    resultText: 'did the new thing',
    cwd: '/Users/x/repos/beta',
    status: 'done',
    finishedAt: '2026-07-15T12:00:00.000Z',
    prUrl: 'https://github.com/x/beta/pull/9',
    stats: { outputTokens: 500, inputTokens: 100 },
  };

  before(async () => {
    dataDir = mkTempDataDir();
    fs.writeFileSync(
      path.join(dataDir, 'archive.jsonl'),
      [JSON.stringify(A), 'not json {', JSON.stringify(B), ''].join('\n')
    );
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
    await putJson(base, '/api/manager/config', { enabled: false });
  });

  after(async () => {
    await killChild(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('GET /api/archive — slim items newest-first, corrupt lines skipped, stats summed', async () => {
    const res = await fetch(`${base}/api/archive`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total, 2); // the corrupt line is not a record
    assert.equal(body.items.length, 2);
    assert.equal(body.items[0].id, B.id); // newest (last appended) first
    assert.equal(body.items[1].id, A.id);
    for (const f of ['prompt', 'resultText', 'acceptanceCriteria']) {
      assert.ok(!(f in body.items[0]), `slim item leaked ${f}`);
    }
    assert.equal(body.stats.total, 2);
    assert.equal(body.stats.tokensOut, 1500);
    assert.equal(body.stats.tokensIn, 300);
    assert.equal(body.stats.perRepo.alpha, 1);
    assert.equal(body.stats.perRepo.beta, 1);
    // both finishedAt dates are Wednesdays — their Monday keys
    assert.equal(body.stats.perWeek['2026-06-29'], 1);
    assert.equal(body.stats.perWeek['2026-07-13'], 1);
  });

  test('GET /api/archive/:id — full record; unknown id 404', async () => {
    const res = await fetch(`${base}/api/archive/${A.id}`);
    assert.equal(res.status, 200);
    const full = await res.json();
    assert.equal(full.prompt, A.prompt);
    assert.equal(full.resultText, A.resultText);
    const miss = await fetch(`${base}/api/archive/nope`);
    assert.equal(miss.status, 404);
  });
});

describe('archive browser (empty)', () => {
  let child, base, dataDir;

  before(async () => {
    dataDir = mkTempDataDir(); // no archive.jsonl at all
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
  });

  after(async () => {
    await killChild(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('GET /api/archive — empty payload, not a 500', async () => {
    const res = await fetch(`${base}/api/archive`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.items, []);
    assert.equal(body.total, 0);
    assert.equal(body.stats.tokensOut, 0);
  });
});

// A cooldown that outlives its cause (new CLI login, upgraded plan) needs a
// supported exit — before POST /api/cooldown/clear, the only way out was
// editing settings.json around a restart, which the shutdown flush clobbers.
describe('cooldown clear', () => {
  let child, base, dataDir;

  before(async () => {
    dataDir = mkTempDataDir();
    // Seed a live cooldown so the clear has something real to lift.
    fs.writeFileSync(
      path.join(dataDir, 'settings.json'),
      JSON.stringify({ cooldownUntil: Date.now() + 3600_000, cooldownReason: 'seeded by test' })
    );
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
    await putJson(base, '/api/manager/config', { enabled: false });
  });

  after(async () => {
    await killChild(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('POST /api/cooldown/clear — lifts a persisted cooldown', async () => {
    let cfg = await (await fetch(`${base}/api/config`)).json();
    assert.ok(cfg.cooldownUntil > Date.now(), 'seeded cooldown should be active after boot');

    const res = await postJson(base, '/api/cooldown/clear', {});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });

    cfg = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfg.cooldownUntil, 0);
  });

  test('cleared cooldown survives a restart (persisted, not just in-memory)', async () => {
    // clear() saves through the debounce; give it a beat, then bounce the server.
    await new Promise((r) => setTimeout(r, 700));
    await killChild(child);
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfg.cooldownUntil, 0);
  });
});

describe('contracts API', () => {
  let child, base, dataDir;
  const auth = { Authorization: `Bearer ${TEST_TOKEN}` };
  const get = (p) => fetch(`${base}${p}`, { headers: auth });
  const post = (body) =>
    fetch(`${base}/api/contracts`, { method: 'POST', headers: { ...JSON_HEADERS, ...auth }, body: JSON.stringify(body) });

  before(async () => {
    dataDir = mkTempDataDir();
    fs.writeFileSync(path.join(dataDir, 'auth-token'), TEST_TOKEN);
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
  });

  after(async () => {
    await killChild(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('the token gate covers every contracts route', async () => {
    assert.equal((await fetch(`${base}/api/contracts`)).status, 401);
    assert.equal((await fetch(`${base}/api/contracts/x`)).status, 401);
    assert.equal((await fetch(`${base}/api/contracts/x/1`)).status, 401);
    const res = await postJson(base, '/api/contracts', { name: 'x', content: 'y' });
    assert.equal(res.status, 401);
  });

  test('POST publishes v1, then v2, and a repeat body is created:false', async () => {
    let res = await post({ name: 'schema', content: '{"a":1}', ext: 'json', taskId: 't1' });
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.equal(body.created, true);
    assert.equal(body.contract.version, 1);
    assert.equal(body.contract.ext, 'json');
    assert.equal(body.contract.taskId, 't1');

    res = await post({ name: 'schema', content: '{"a":1}', ext: 'json' });
    body = await res.json();
    assert.equal(body.created, false);
    assert.equal(body.contract.version, 1);

    body = await (await post({ name: 'schema', content: '{"a":2}', ext: 'json' })).json();
    assert.equal(body.created, true);
    assert.equal(body.contract.version, 2);
  });

  test('a new version is announced over SSE so the Contracts tab can refresh', async () => {
    const res = await fetch(`${base}/api/events`, { headers: auth });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    try {
      await post({ name: 'sse-contract', content: 'one' });
      let seen = '';
      const deadline = Date.now() + 5000;
      while (!seen.includes('"type":"contracts"') && Date.now() < deadline) {
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise((r) => setTimeout(() => r({ done: true }), 5000)),
        ]);
        if (done) break;
        seen += dec.decode(value, { stream: true });
      }
      assert.match(seen, /"type":"contracts"/);
    } finally {
      await reader.cancel();
    }
  });

  test('PUT and DELETE on a version compat mark it by hand and undo it', async () => {
    await post({ name: 'mark', content: 'a\nb\n' });
    await post({ name: 'mark', content: 'a\n' });
    const send = (method, body, version = 2) =>
      fetch(`${base}/api/contracts/mark/${version}/compat`, {
        method, headers: { ...JSON_HEADERS, ...auth }, body: body === undefined ? undefined : JSON.stringify(body),
      });

    assert.equal((await fetch(`${base}/api/contracts/mark/2/compat`, { method: 'DELETE' })).status, 401);
    for (const bad of [undefined, {}, { breaking: true }, { breaking: 'false' }, { breaking: false, reason: 'x' }]) {
      const res = await send('PUT', bad);
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.equal((await res.json()).error, 'only { "breaking": false } is supported');
    }
    assert.equal((await send('PUT', { breaking: false }, 1)).status, 400);
    assert.equal((await send('PUT', { breaking: false }, 9)).status, 404);

    let res = await send('PUT', { breaking: false });
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.deepEqual(Object.keys(body), ['contract']);
    assert.equal(body.contract.compat.manual, true);
    assert.equal((await send('PUT', { breaking: false })).status, 409);

    for (let i = 0; i < 2; i++) {
      res = await send('DELETE');
      assert.equal(res.status, 200);
      body = await res.json();
      assert.deepEqual(Object.keys(body), ['contract']);
      assert.equal(body.contract.compat.breaking, true);
    }
  });

  test('GET /api/contracts lists latest metadata without content', async () => {
    const res = await get('/api/contracts');
    assert.equal(res.status, 200);
    const { contracts } = await res.json();
    const row = contracts.find((c) => c.name === 'schema');
    assert.equal(row.version, 2);
    assert.ok(!('content' in row));
  });

  test('GET /api/contracts/:name returns the latest with content', async () => {
    const body = await (await get('/api/contracts/schema')).json();
    assert.equal(body.contract.version, 2);
    assert.equal(body.content, '{"a":2}');
  });

  test('GET /api/contracts/:name/:version returns that version', async () => {
    const body = await (await get('/api/contracts/schema/1')).json();
    assert.equal(body.contract.version, 1);
    assert.equal(body.content, '{"a":1}');
  });

  test('404 for an unknown name or version', async () => {
    assert.equal((await get('/api/contracts/missing')).status, 404);
    assert.equal((await get('/api/contracts/schema/9')).status, 404);
    assert.equal((await get('/api/contracts/missing/1')).status, 404);
  });

  test('400 for invalid input, with a JSON error body', async () => {
    for (const bad of [
      { name: '../etc', content: 'x' },
      { name: 'ok', content: 'a\0b' },
      { name: 'ok', content: 'x', ext: '.exe' },
      { name: 'ok' },
      { content: 'x' },
    ]) {
      const res = await post(bad);
      assert.equal(res.status, 400, JSON.stringify(bad).slice(0, 60));
      assert.equal(typeof (await res.json()).error, 'string');
    }
    assert.equal((await get('/api/contracts/schema/abc')).status, 400);
    assert.equal((await get('/api/contracts/schema/0')).status, 400);
    assert.equal((await get('/api/contracts/Bad_Name')).status, 400);
    // URL-encoded traversal reaches the handler as a decoded param and is refused there.
    assert.equal((await get('/api/contracts/..%2F..%2Ftasks')).status, 400);
    const res = await fetch(`${base}/api/contracts`, { method: 'POST', headers: { ...JSON_HEADERS, ...auth }, body: '[1]' });
    assert.equal(res.status, 400);
  });

  test('a 1 MB body of characters JSON escapes is accepted; one byte over is 400', async () => {
    const max = 1024 * 1024;
    // Newlines escape to two bytes each, so the request body is over 2 MB.
    let res = await post({ name: 'huge', content: '\n'.repeat(max) });
    assert.equal(res.status, 200);
    const back = await (await get('/api/contracts/huge')).json();
    assert.equal(back.content.length, max);
    res = await post({ name: 'huge2', content: 'a'.repeat(max + 1) });
    assert.equal(res.status, 400);
  });

  test('contracts survive a server restart', async () => {
    await killChild(child);
    ({ child, base } = await bootServer({ KFK_DATA_DIR: dataDir }));
    const body = await (await get('/api/contracts/schema')).json();
    assert.equal(body.contract.version, 2);
    assert.equal(body.content, '{"a":2}');
  });
});
