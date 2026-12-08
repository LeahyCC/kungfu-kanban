const { test } = require('node:test');
const assert = require('node:assert/strict');

// Own temp data dir, before any lib require: see test/helpers/temp-data-dir.js.
require('./helpers/temp-data-dir');

const { nextRunnable, notifyGroupCompletions, buildPrompt, buildArgs, setPythonProbe } = require('../lib/runner');
const store = require('../lib/store');

function withTasks(tasks, fn) {
  store.state.tasks.push(...tasks);
  try {
    fn();
  } finally {
    store.state.tasks.length = store.state.tasks.length - tasks.length;
  }
}

// --- buildPrompt ---------------------------------------------------------

test('buildPrompt: plain task keeps its prompt first, UI-verify convention appended', () => {
  const out = buildPrompt({ prompt: 'do the thing' });
  assert.match(out, /^do the thing\n\n/);
  assert.match(out, /Standing convention — verifying UI work/);
  assert.match(out, /npx playwright/);
});

test('buildPrompt: foreground convention is appended to every prompt', () => {
  const out = buildPrompt({ prompt: 'do the thing' });
  assert.match(out, /Standing convention — long commands/);
  assert.match(out, /Bash timeout at 600000 ms/);
  assert.match(out, /no `;` or `&&` chains, no redirects/);
});

// 2026-12-04: four cards did their work, then ended "Blocked on permission"
// trying to Stop-Process a dev server the board reaps anyway.
test('buildPrompt: worktree cards are told the board stops their servers', () => {
  const out = buildPrompt({ prompt: 'do the thing', worktree: true });
  assert.match(out, /Standing convention for servers you start/);
  assert.match(out, /the board stops whatever is still running in this worktree/);
  assert.match(out, /Never look processes up by name, port or command line to kill them/);
});

test('buildPrompt: a card in the user\'s own checkout gets no such promise (it is not reaped)', () => {
  const out = buildPrompt({ prompt: 'do the thing', worktree: false });
  assert.doesNotMatch(out, /servers you start/);
});

function withPlatform(value, fn) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value });
  try {
    fn();
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
}

const STUB = 'C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe\r\nC:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe\r\n';
const NO_PY = /do not call `python` or `python3`/;

function withProbe(out, fn) {
  let calls = 0;
  setPythonProbe(() => {
    calls++;
    return out;
  });
  try {
    fn(() => calls);
  } finally {
    setPythonProbe();
  }
}

test('buildPrompt: win32 with only Store stubs gets the no-python line', () => {
  withProbe(STUB, () => {
    withPlatform('win32', () => assert.match(buildPrompt({ prompt: 'body' }), NO_PY));
  });
});

test('buildPrompt: win32 with nothing found gets the no-python line', () => {
  withProbe('', () => {
    withPlatform('win32', () => assert.match(buildPrompt({ prompt: 'body' }), NO_PY));
  });
});

test('buildPrompt: win32 with a real python gets no no-python line', () => {
  withProbe(STUB + 'C:\\Python312\\python.exe\r\n', () => {
    withPlatform('win32', () => assert.doesNotMatch(buildPrompt({ prompt: 'body' }), /python/));
  });
});

test('buildPrompt: detection runs once and is cached', () => {
  withProbe('', (calls) => {
    withPlatform('win32', () => {
      buildPrompt({ prompt: 'a' });
      buildPrompt({ prompt: 'b' });
    });
    assert.equal(calls(), 1);
  });
});

test('buildPrompt: non-Windows never adds the line and never runs detection', () => {
  withProbe('', (calls) => {
    withPlatform('linux', () => assert.doesNotMatch(buildPrompt({ prompt: 'body' }), /python/));
    assert.equal(calls(), 0);
  });
});

test('buildPrompt: missing prompt falls back to an empty string (no orphan convention)', () => {
  assert.equal(buildPrompt({}), '');
});

test('buildPrompt: skills list is prepended as a "Use the following installed skill(s)" block', () => {
  const out = buildPrompt({ prompt: 'body', skills: ['kungfu-todo', 'ponytail'] });
  assert.match(out, /^Use the following installed skill\(s\)/);
  assert.match(out, /- kungfu-todo/);
  assert.match(out, /- ponytail/);
  assert.match(out, /\n\nbody\n\n/);
});

test('buildPrompt: empty skills array does not add the skills block', () => {
  assert.match(buildPrompt({ prompt: 'body', skills: [] }), /^body\n\n/);
});

test('buildPrompt: skillsAuto prepends the "review your installed skills" line', () => {
  const out = buildPrompt({ prompt: 'body', skillsAuto: true });
  assert.match(out, /^Review your installed skills/);
  assert.match(out, /\n\nbody\n\n/);
});

test('buildPrompt: skills + skillsAuto combine, skillsAuto wraps outermost, convention last', () => {
  const out = buildPrompt({ prompt: 'body', skills: ['x'], skillsAuto: true });
  const expectedPrefix =
    'Review your installed skills and use any that are genuinely relevant to this task via the Skill tool.\n\n' +
    'Use the following installed skill(s) via the Skill tool where relevant to this task:\n- x\n\nbody\n\n';
  assert.ok(out.startsWith(expectedPrefix), out.slice(0, 200));
  assert.match(out, /Standing convention — verifying UI work/);
});

// --- buildArgs -------------------------------------------------------------

test('buildArgs: minimal task produces just the output flags, --strict-mcp-config and -p', () => {
  const args = buildArgs({ id: 'abc', prompt: 'hi', model: 'default' }, null);
  assert.deepEqual(args, ['--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '-p']);
});

// Cards used to load every MCP connector in the user's global config: 16,400
// tokens of context on every turn and about 2 s of startup on a machine with
// 65 configured, for tools a coding card almost never calls. Now a card loads
// none unless it sets `mcp`.
test('buildArgs: a card loads no MCP connectors unless it sets mcp', () => {
  for (const mcp of [undefined, false, null]) {
    const args = buildArgs({ id: 'a', prompt: 'p', mcp }, null);
    assert.ok(args.includes('--strict-mcp-config'), `mcp ${mcp}: strict`);
    assert.ok(!args.includes('--mcp-config'), 'and no config is passed, so none load');
  }
  assert.ok(!buildArgs({ id: 'a', prompt: 'p', mcp: true }, null).includes('--strict-mcp-config'));
});

// The prompt travels on stdin (claude-spawn.js), never argv: Windows caps a
// command line at 32767 chars, and a hyphen-leading prompt can't be misread as a flag.
test('buildArgs: the prompt never appears on argv', () => {
  for (const prompt of ['---', '- something', 'x'.repeat(40_000)]) {
    const args = buildArgs({ id: 'a', prompt, model: 'default' }, null);
    assert.equal(args[args.length - 1], '-p');
    assert.ok(!args.some((a) => a.includes(prompt)), 'prompt leaked onto argv');
  }
});

test('buildArgs: every flag lands before the trailing -p', () => {
  const args = buildArgs(
    { id: 'abcdef12', prompt: '--- go', model: 'opus', effort: 'high', permissionMode: 'plan', agent: 'explore', worktree: true, cwd: '/repo' },
    null,
  );
  assert.equal(args[args.length - 1], '-p');
  for (const flag of ['--output-format', '--verbose', '--strict-mcp-config', '--model', '--effort', '--permission-mode', '--agent', '--worktree', '--add-dir']) {
    assert.ok(args.indexOf(flag) > -1 && args.indexOf(flag) < args.length - 1, `${flag} must precede -p`);
  }
});

test('buildArgs: effModel wins over task.model when both are given', () => {
  const args = buildArgs({ id: 'abc', prompt: 'hi', model: 'opus' }, 'sonnet');
  assert.ok(args.includes('--model'));
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
});

test('buildArgs: falls back to task.model when no effModel is given', () => {
  const args = buildArgs({ id: 'abc', prompt: 'hi', model: 'haiku' }, null);
  assert.equal(args[args.indexOf('--model') + 1], 'haiku');
});

test('buildArgs: "default" model (from either source) never adds --model', () => {
  assert.ok(!buildArgs({ id: 'a', prompt: 'p', model: 'default' }, 'default').includes('--model'));
  assert.ok(!buildArgs({ id: 'a', prompt: 'p', model: 'default' }, null).includes('--model'));
});

test('buildArgs: effort is only appended when set and not "default"', () => {
  assert.ok(!buildArgs({ id: 'a', prompt: 'p', effort: 'default' }, null).includes('--effort'));
  assert.ok(!buildArgs({ id: 'a', prompt: 'p' }, null).includes('--effort'));
  const args = buildArgs({ id: 'a', prompt: 'p', effort: 'high' }, null);
  assert.equal(args[args.indexOf('--effort') + 1], 'high');
});

test('buildArgs: permissionMode and agent are appended only when present', () => {
  const bare = buildArgs({ id: 'a', prompt: 'p' }, null);
  assert.ok(!bare.includes('--permission-mode'));
  assert.ok(!bare.includes('--agent'));
  const full = buildArgs({ id: 'a', prompt: 'p', permissionMode: 'plan', agent: 'explore' }, null);
  assert.equal(full[full.indexOf('--permission-mode') + 1], 'plan');
  assert.equal(full[full.indexOf('--agent') + 1], 'explore');
});

test('buildArgs: worktree true adds --worktree kanban-<id8prefix> and --add-dir when cwd is set', () => {
  const args = buildArgs({ id: 'abcdef1234567890', prompt: 'p', worktree: true, cwd: '/repo' }, null);
  assert.equal(args[args.indexOf('--worktree') + 1], 'kanban-abcdef12');
  assert.equal(args[args.indexOf('--add-dir') + 1], '/repo');
});

test('buildArgs: worktree true without cwd adds --worktree but no --add-dir', () => {
  const args = buildArgs({ id: 'abcdef1234567890', prompt: 'p', worktree: true }, null);
  assert.ok(args.includes('--worktree'));
  assert.ok(!args.includes('--add-dir'));
});

test('buildArgs: worktree false/absent never adds --worktree or --add-dir even with cwd set', () => {
  const args = buildArgs({ id: 'a', prompt: 'p', cwd: '/repo' }, null);
  assert.ok(!args.includes('--worktree'));
  assert.ok(!args.includes('--add-dir'));
});

// --- nextRunnable full table -------------------------------------------------

test('nextRunnable: returns null when nothing is queued', () => {
  assert.equal(nextRunnable(), null);
});

test('nextRunnable: skips a queued card whose deps are unmet', () => {
  const dep = { id: 'dep', status: 'backlog' };
  const blocked = { id: 'blocked', status: 'queued', deps: ['dep'] };
  withTasks([dep, blocked], () => {
    assert.equal(nextRunnable(), null);
  });
});

test('nextRunnable: FIFO — among equal priority ungrouped cards, the older (later in array) one wins', () => {
  const newer = { id: 'newer', status: 'queued', priority: 0 };
  const older = { id: 'older', status: 'queued', priority: 0 };
  // state.tasks is newest-first in real use; pushing newer then older puts
  // "older" at the highest index, which nextRunnable visits first.
  withTasks([newer, older], () => {
    assert.equal(nextRunnable().id, 'older');
  });
});

test('nextRunnable: higher priority wins over FIFO order', () => {
  const older = { id: 'older', status: 'queued', priority: 0 };
  const newerHighPriority = { id: 'newer', status: 'queued', priority: 3 };
  withTasks([newerHighPriority, older], () => {
    assert.equal(nextRunnable().id, 'newer');
  });
});

// 2026-09-10 batch defect: a group used to be a hard lane (at most one
// running member at a time), so an imported batch's queue:true first wave
// launched together and then every card after that ran one at a time,
// including unrelated follow-ups sharing the group. `after:` chains already
// order anything that must run in sequence, so the lane added nothing but
// serialization.

test('nextRunnable: a running group member no longer blocks a queued sibling — groups do not serialize', () => {
  const busy = { id: 'g-running', status: 'running', group: 'batch-1' };
  const a = { id: 'g-a', status: 'queued', group: 'batch-1' };
  const b = { id: 'g-b', status: 'queued', group: 'batch-1' };
  withTasks([busy, a, b], () => {
    const picked = nextRunnable();
    assert.ok(picked === a || picked === b, 'a queued sibling is runnable even while another member of the same group runs');
  });
});

test('nextRunnable: a "stopping" group member also no longer blocks a queued sibling', () => {
  const stopping = { id: 'g-stop', status: 'stopping', group: 'batch-1' };
  const a = { id: 'g-a', status: 'queued', group: 'batch-1' };
  withTasks([stopping, a], () => {
    assert.equal(nextRunnable(), a);
  });
});

test('nextRunnable: every queued member of a group is runnable at once (no per-group cap)', () => {
  const done = { id: 'g-running', status: 'done', group: 'batch-1' };
  const a = { id: 'g-a', status: 'queued', group: 'batch-1' };
  const b = { id: 'g-b', status: 'queued', group: 'batch-1' };
  withTasks([done, a, b], () => {
    const picked = nextRunnable();
    assert.ok(picked === a || picked === b);
  });
});

test('nextRunnable: a card from a group that already has progress is preferred over a fresh group, regardless of visit order or priority', () => {
  const progressDone = { id: 'a-done', status: 'done', group: 'A' };
  const progressQueued = { id: 'a-queued', status: 'queued', group: 'A', priority: 0 };
  const freshQueued = { id: 'b-queued', status: 'queued', group: 'B', priority: 3 };
  withTasks([progressDone, progressQueued, freshQueued], () => {
    assert.equal(nextRunnable().id, 'a-queued');
  });
  // Same outcome with visit order reversed.
  withTasks([freshQueued, progressQueued, progressDone], () => {
    assert.equal(nextRunnable().id, 'a-queued');
  });
});

test('nextRunnable: ungrouped queued cards are never treated as "in progress"', () => {
  const ungrouped = { id: 'u', status: 'queued', priority: 0 };
  const groupedFresh = { id: 'g', status: 'queued', group: 'G', priority: 0 };
  withTasks([ungrouped, groupedFresh], () => {
    // neither has progress, so it falls through to FIFO (ungrouped pushed first
    // -> lower index -> visited second -> ungrouped is "newer"); grouped (pushed
    // second, higher index) is visited first and wins the FIFO tie.
    assert.equal(nextRunnable().id, 'g');
  });
});

// --- notifyGroupCompletions edge cases ---------------------------------------

test('notifyGroupCompletions: a partially-done group is not stamped', () => {
  const a = { id: 'p-a', status: 'done', group: 'partial', finishedAt: '2026-01-01T00:00:00Z' };
  const b = { id: 'p-b', status: 'queued', group: 'partial' };
  withTasks([a, b], () => {
    notifyGroupCompletions();
    assert.equal(a.groupNotified, undefined);
  });
});

test('notifyGroupCompletions: stamps the group once and does not re-fire on later pumps', () => {
  store.state.settings.notifyMac = false;
  const a = { id: 'gc-a', status: 'done', group: 'batch-x', finishedAt: '2026-01-01T00:00:00Z' };
  const b = { id: 'gc-b', status: 'done', group: 'batch-x', finishedAt: '2026-01-02T00:00:00Z' };
  withTasks([a, b], () => {
    notifyGroupCompletions();
    assert.ok(a.groupNotified || b.groupNotified);
    const stamped = { a: a.groupNotified, b: b.groupNotified };
    notifyGroupCompletions();
    assert.deepEqual({ a: a.groupNotified, b: b.groupNotified }, stamped);
  });
});

test('notifyGroupCompletions: stamps specifically the last-finished member of the group', () => {
  const a = { id: 'lf-a', status: 'done', group: 'lf', finishedAt: '2026-01-01T00:00:00Z' };
  const b = { id: 'lf-b', status: 'done', group: 'lf', finishedAt: '2026-03-01T00:00:00Z' };
  const c = { id: 'lf-c', status: 'done', group: 'lf', finishedAt: '2026-02-01T00:00:00Z' };
  withTasks([a, b, c], () => {
    notifyGroupCompletions();
    assert.equal(b.groupNotified, true);
    assert.equal(a.groupNotified, undefined);
    assert.equal(c.groupNotified, undefined);
  });
});

test('notifyGroupCompletions: a group with one member already stamped is skipped entirely (no double-stamping the rest)', () => {
  const a = { id: 'al-a', status: 'done', group: 'already', finishedAt: '2026-01-01T00:00:00Z', groupNotified: true };
  const b = { id: 'al-b', status: 'done', group: 'already', finishedAt: '2026-01-02T00:00:00Z' };
  withTasks([a, b], () => {
    notifyGroupCompletions();
    assert.equal(b.groupNotified, undefined);
  });
});

test('notifyGroupCompletions: ungrouped tasks and an empty board are ignored without error', () => {
  const ungrouped = { id: 'ng', status: 'done', finishedAt: '2026-01-01T00:00:00Z' };
  withTasks([ungrouped], () => {
    assert.doesNotThrow(() => notifyGroupCompletions());
  });
});

// --- board-default model/effort resolution ---------------------------------

test('buildArgs: a "default" card resolves to the board default model/effort', () => {
  const prevM = store.state.settings.defaultModel;
  const prevE = store.state.settings.defaultEffort;
  store.state.settings.defaultModel = 'sonnet';
  store.state.settings.defaultEffort = 'high';
  try {
    const args = buildArgs({ id: 'a', prompt: 'p', model: 'default', effort: 'default' }, null);
    assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
    assert.equal(args[args.indexOf('--effort') + 1], 'high');
    // an explicit card choice still wins over the board default
    const explicit = buildArgs({ id: 'a', prompt: 'p', model: 'haiku', effort: 'low' }, null);
    assert.equal(explicit[explicit.indexOf('--model') + 1], 'haiku');
    assert.equal(explicit[explicit.indexOf('--effort') + 1], 'low');
    // and so does the fallback-ladder model
    const ladder = buildArgs({ id: 'a', prompt: 'p', model: 'default' }, 'opus');
    assert.equal(ladder[ladder.indexOf('--model') + 1], 'opus');
  } finally {
    if (prevM === undefined) delete store.state.settings.defaultModel;
    else store.state.settings.defaultModel = prevM;
    if (prevE === undefined) delete store.state.settings.defaultEffort;
    else store.state.settings.defaultEffort = prevE;
  }
});

test('buildArgs: no board default → "default" still adds no --model/--effort', () => {
  const prevM = store.state.settings.defaultModel;
  const prevE = store.state.settings.defaultEffort;
  delete store.state.settings.defaultModel;
  delete store.state.settings.defaultEffort;
  try {
    const args = buildArgs({ id: 'a', prompt: 'p', model: 'default', effort: 'default' }, null);
    assert.ok(!args.includes('--model'));
    assert.ok(!args.includes('--effort'));
  } finally {
    if (prevM !== undefined) store.state.settings.defaultModel = prevM;
    if (prevE !== undefined) store.state.settings.defaultEffort = prevE;
  }
});

test('buildArgs: a BLOCKED board default steps down the ladder (no relaunch loop)', () => {
  const models = require('../lib/models');
  const prevM = store.state.settings.defaultModel;
  const prevB = store.state.settings.modelBlocks;
  store.state.settings.defaultModel = 'sonnet';
  store.state.settings.modelBlocks = { sonnet: Date.now() + 30 * 60_000 };
  try {
    // the ladder must apply to the board default too — otherwise a card left
    // on 'default' relaunches into the same blocked model forever
    assert.equal(models.effective('sonnet'), 'haiku');
    const args = buildArgs({ id: 'a', prompt: 'p', model: 'default' }, null);
    assert.equal(args[args.indexOf('--model') + 1], 'haiku');
  } finally {
    if (prevM === undefined) delete store.state.settings.defaultModel;
    else store.state.settings.defaultModel = prevM;
    if (prevB === undefined) delete store.state.settings.modelBlocks;
    else store.state.settings.modelBlocks = prevB;
  }
});
