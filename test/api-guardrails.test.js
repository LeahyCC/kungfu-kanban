// HTTP contract checks found while running the board as lead on 2026-12-01:
//   - PATCH {"permissions":"auto"} answered 200 and changed nothing (the field
//     is permissionMode), so a caller had no way to see the mistake.
//   - A body that is not valid JSON (single backslashes in a Windows path) got
//     Express's HTML error page with a stack trace of absolute paths.
//   - A PATCH sent while a card was stopping got 409 "task is running", which
//     read as if the stop had failed, and /run said "already running".
// Boots the real server.js on a random port with its own temp data dir, and a
// fake claude (test/helpers/fake-claude.js) so a card can run for free.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const FAKE_CLAUDE = path.join(__dirname, 'helpers', 'fake-claude.js');
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const FAKE_EXIT_MS = 1500;

let child;
let base;
let dataDir;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 30000);
    const proc = spawn(process.execPath, ['-r', FAKE_CLAUDE, 'server.js'], {
      cwd: ROOT,
      env: {
        ...process.env, PORT: String(port), HOST: '127.0.0.1', KFK_TEST: '1',
        KFK_DATA_DIR: dataDir, FAKE_CLAUDE_EXIT_MS: String(FAKE_EXIT_MS),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d; });
    let exited = false;
    proc.once('exit', () => { exited = true; });
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100 && !exited; i++) {
      try {
        await fetch(`${url}/api/config`);
        return { proc, url };
      } catch {
        await sleep(150);
      }
    }
    proc.kill();
    if (!/EADDRINUSE/.test(stderr) && exited) throw new Error(`test server died:\n${stderr.slice(-1000)}`);
  }
  throw new Error('could not boot test server');
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-guardrails-'));
  ({ proc: child, url: base } = await boot());
});

after(async () => {
  child.kill();
  await sleep(300);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, route, body, rawBody) {
  const res = await fetch(base + route, {
    method,
    headers: JSON_HEADERS,
    body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, type: res.headers.get('content-type') || '', text, json };
}

async function newCard(extra = {}) {
  const r = await call('POST', '/api/tasks', { title: 'guardrail card', prompt: 'x', cwd: dataDir, ...extra });
  assert.equal(r.status, 200, r.text);
  return r.json;
}

test('PATCH with an unknown field is a 400 that names it and changes nothing', async () => {
  const card = await newCard();
  const r = await call('PATCH', `/api/tasks/${card.id}`, { permissions: 'auto', title: 'renamed' });
  assert.equal(r.status, 400, r.text);
  assert.deepEqual(r.json.unknown, ['permissions']);
  assert.match(r.json.error, /permissions \(did you mean permissionMode\?\)/);
  const after = (await call('GET', `/api/tasks/${card.id}`)).json;
  assert.equal(after.permissionMode, card.permissionMode);
  assert.equal(after.title, 'guardrail card', 'a rejected PATCH applies none of its fields');
});

test('PATCH with only known fields still works', async () => {
  const card = await newCard();
  const r = await call('PATCH', `/api/tasks/${card.id}`, { permissionMode: 'auto', deps: [], schedule: '' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.permissionMode, 'auto');
});

test('POST /api/tasks with an unknown field is a 400 and creates no card', async () => {
  const before = (await call('GET', '/api/tasks')).json.length;
  const r = await call('POST', '/api/tasks', { title: 'typo card', perms: 'auto' });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /perms \(did you mean permissionMode\?\)/);
  assert.equal((await call('GET', '/api/tasks')).json.length, before);
});

test('a body that is not valid JSON gets a JSON 400 with no stack trace, on every /api route', async () => {
  // Single backslashes: the Windows-path mistake that first showed the HTML page.
  const bad = String.raw`{"worktreeRoot": "E:\Git\.worktrees"}`;
  for (const [method, route] of [['PUT', '/api/settings'], ['POST', '/api/tasks'], ['PATCH', '/api/tasks/nope'], ['POST', '/api/import']]) {
    const r = await call(method, route, undefined, bad);
    assert.equal(r.status, 400, `${method} ${route}: ${r.text}`);
    assert.match(r.type, /application\/json/, `${method} ${route} answered ${r.type}`);
    assert.match(r.json.error, /not valid JSON/);
    assert.ok(!r.text.includes('node_modules') && !/\n\s+at /.test(r.text), `${method} ${route} leaked a stack: ${r.text}`);
  }
});

test('an unknown /api route is a JSON 404', async () => {
  const r = await call('GET', '/api/no-such-thing');
  assert.equal(r.status, 404);
  assert.match(r.type, /application\/json/);
  assert.match(r.json.error, /no such API route/);
});

test('while a card is stopping, edits and runs get a 409 that says so, and work once it reaches Review', async () => {
  const card = await newCard();
  const run = await call('POST', `/api/tasks/${card.id}/run`);
  assert.equal(run.status, 200, run.text);
  assert.equal(run.json.started, true);
  await sleep(500); // past the async pre-launch step, so the fake child exists
  const stop = await call('POST', `/api/tasks/${card.id}/stop`);
  assert.deepEqual(stop.json, { stopping: true });

  const patch = await call('PATCH', `/api/tasks/${card.id}`, { permissionMode: 'auto' });
  assert.equal(patch.status, 409);
  assert.match(patch.json.error, /stopping/);
  const rerun = await call('POST', `/api/tasks/${card.id}/run`);
  assert.equal(rerun.status, 409);
  assert.match(rerun.json.error, /stopping/);

  await sleep(FAKE_EXIT_MS + 1000);
  const stopped = (await call('GET', `/api/tasks/${card.id}`)).json;
  assert.equal(stopped.status, 'review');
  const retry = await call('PATCH', `/api/tasks/${card.id}`, { permissionMode: 'auto' });
  assert.equal(retry.status, 200, retry.text);
  assert.equal((await call('GET', `/api/tasks/${card.id}`)).json.permissionMode, 'auto');
});
