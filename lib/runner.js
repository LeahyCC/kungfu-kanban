// Spawns the Claude Code CLI for a task and streams its output.
// Uses `claude -p --output-format stream-json`, which runs on the user's
// subscription login (OAuth) — no API key, no token billing.
// Follow-ups resume the card's session (`claude -r <id> -p …`) so the agent
// keeps its full context. A subscription-limit failure trips the cooldown:
// the card requeues and all auto flow pauses until the limit resets.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { spawnClaude } = require('./claude-spawn');
const { state, save, getTask, appendTranscript, flushTranscripts, clearTranscript, touch } = require('./store');
const { notify } = require('./notify');
const prflow = require('./prflow');
const wtcleanup = require('./wtcleanup');
const publish = require('./publish');
const cooldown = require('./cooldown');
const offline = require('./offline');
const budget = require('./budget');
const authgate = require('./authgate');
const errlog = require('./errlog');
const models = require('./models');
const awake = require('./awake');
const deps = require('./deps');
const { setStatus, countFollowUp } = require('./transitions');
const jev = require('./jev');
const { broadcast, subEnv } = require('./bus');

const running = new Map(); // taskId -> child process
const starting = new Set(); // taskIds mid-startResume (async) — hold their slot
const teleAt = new Map(); // taskId -> last telemetry broadcast (ms)
const lastAssistantText = new Map(); // taskId -> most recent streamed assistant text block
let onFinish = () => {};

function setOnFinish(fn) {
  onFinish = fn;
}

// Frontend cards kept passing review on static code review alone — no agent
// ever proved the DOM rendered or a click handler fired. Every card gets this
// standing convention; it self-gates, so non-UI work just ignores it. On-demand
// npx/--no-save on purpose: playwright is deliberately not a dependency of this
// app (npx's cache and the browser cache are per-machine, so downloads happen
// once, not per card — see CLAUDE.md's PR protocol for why not postinstall).
// Note `npx --package playwright node script.js` does NOT work: modern npm
// puts the package's bin on PATH but sets no NODE_PATH for a child node.
const UI_VERIFY =
  'Standing convention — verifying UI work: if your changes touch UI (HTML/CSS/frontend JS), do not ' +
  'report done on code review alone. Prove the change in a real headless browser and state what you ' +
  'verified in your final report. Quick visual proof from any directory: ' +
  '`npx playwright screenshot <url> out.png`. Scripted checks (clicks, console errors, computed ' +
  'styles): `npm i --no-save playwright` in the project you are working in, then a small ' +
  '`require(\'playwright\')` script. If the browser binary is missing, `npx playwright install ' +
  'chromium` once — it caches per-machine.';

// Headless cards end the moment a turn ends, so a command left running in the
// background is never collected: the agent says "I'll check when it lands" and
// the session stops with nothing committed. Keep long commands in the foreground.
const FOREGROUND =
  'Standing convention — long commands: run builds, tests and other long commands in the foreground ' +
  'as one plain command, with the Bash timeout at 600000 ms. Never start something in the background ' +
  'and end your turn waiting for it: the session ends when your turn ends and nothing resumes it. ' +
  'If a command cannot finish within 10 minutes, do not run it, and say so in your final report. ' +
  'Prefer one plain command per tool call: no `;` or `&&` chains, no redirects.';

// Worktree cards kept finishing their work and then landing "Blocked on
// permission": the agent looked its dev server up by command line (PowerShell
// Get-CimInstance, Stop-Process) to kill it, and `auto` refuses that. The board
// already stops whatever is still running in the card's worktree when the run
// ends (wtcleanup.reapRun), so the hunt was never needed. Worktree cards only:
// a card in the user's own checkout is not reaped, so the promise would be false.
const SERVERS =
  'Standing convention for servers you start: if you start a dev server or another long-running ' +
  'process, stop it the ordinary way when you are done, by ending the shell or task that started it. ' +
  'If that does not stop it, leave it running and say so in your final report: the board stops ' +
  'whatever is still running in this worktree when your run ends. Never look processes up by name, ' +
  'port or command line to kill them (`Stop-Process`, `taskkill`, `pkill`, `kill` on a PID you ' +
  'searched for). This card\'s permission mode refuses that, and the card then ends blocked.';

// On a Windows machine without python, `python` and `python3` resolve to Store
// stubs that hang the shell. Only warn agents when no real interpreter exists.
const NO_PYTHON_WIN =
  'This machine has no python: do not call `python` or `python3`.';

// Lists candidates with `where.exe` and never runs python itself (the stub hangs).
function probeWhere() {
  try {
    return execFileSync('where.exe', ['python', 'python3'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return ''; // exit 1 = nothing found; a timeout is treated the same
  }
}

let whereProbe = probeWhere;
let realPython = null; // null = not detected yet; cached for the process

function hasRealPython() {
  if (realPython === null) {
    realPython = String(whereProbe())
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .some((p) => !/[\\/]WindowsApps[\\/]/i.test(p));
  }
  return realPython;
}

// Test hook: swap the probe (or restore the default) and clear the cache.
function setPythonProbe(fn) {
  whereProbe = fn || probeWhere;
  realPython = null;
}

// Tells the agent which file(s) the board will publish as contracts. Worktree
// cards only: that is the only place finish-time publishing reads from.
function publishNote(task) {
  const list = Array.isArray(task.publishes) ? task.publishes : [];
  if (!task.worktree || !list.length) return '';
  const files = list.map((p) => `\`${p.path}\` (contract \`${p.name}\`)`).join(', ');
  return `This card must write ${files} in the repo; the board publishes each as its named contract when the card finishes.`;
}

// The contracts this run was launched against, inlined in full. The fence is
// longer than any backtick run inside the text, so a contract that itself
// contains fenced code cannot close it early.
function contractsBlock(used) {
  return (used || []).map((c) => {
    const longest = Math.max(2, ...(c.content.match(/`+/g) || []).map((m) => m.length));
    const fence = '`'.repeat(longest + 1);
    return `Contract \`${c.name}\` v${c.version} (sha256 ${c.sha256}), built against this exact version:\n${fence}\n${c.content}\n${fence}`;
  }).join('\n\n');
}

// `used` is deps.resolveUses(task), resolved once by the launch path.
function buildPrompt(task, used) {
  let prompt = task.prompt || '';
  if (prompt) {
    prompt = `${prompt}\n\n${UI_VERIFY}\n\n${FOREGROUND}`;
    if (task.worktree) prompt = `${prompt}\n\n${SERVERS}`;
    const pub = publishNote(task);
    if (pub) prompt = `${prompt}\n\n${pub}`;
    const block = contractsBlock(used);
    if (block) prompt = `${prompt}\n\n${block}`;
    if (process.platform === 'win32' && !hasRealPython()) prompt = `${prompt}\n\n${NO_PYTHON_WIN}`;
  }
  if (task.skills && task.skills.length) {
    const lines = task.skills.map((s) => `- ${s}`).join('\n');
    prompt = `Use the following installed skill(s) via the Skill tool where relevant to this task:\n${lines}\n\n${prompt}`;
  }
  if (task.skillsAuto) {
    prompt = `Review your installed skills and use any that are genuinely relevant to this task via the Skill tool.\n\n${prompt}`;
  }
  return prompt;
}

// A card's 'default' model/effort resolves to the board-wide default from ⚙
// Settings at launch time (unset board default = let the CLI pick). An
// explicit fallback-ladder model (effModel) always wins — and the board
// default itself rides models.effective(), so a blocked default steps down
// the ladder instead of relaunching into the same wall forever.
function resolveModel(task, effModel) {
  const m = effModel || task.model;
  if (m && m !== 'default') return m;
  return models.effective(state.settings.defaultModel || '') || '';
}
function resolveEffort(task) {
  const e = task.effort;
  return (!e || e === 'default') ? (state.settings.defaultEffort || '') : e;
}

// A card run loads no MCP connectors unless the card asks for them with
// `mcp: true`. `--strict-mcp-config` with no `--mcp-config` means "none", the
// same trick the Sensei uses. Connectors come from the user's global config,
// not the repo, and a coding card almost never calls one: on a machine with 65
// configured they cost 16,400 tokens of context on every turn and about two
// seconds of startup (measured 2026-11-28).
function mcpArgs(task) {
  return task.mcp ? [] : ['--strict-mcp-config'];
}

function buildArgs(task, effModel) {
  const args = ['--output-format', 'stream-json', '--verbose', ...mcpArgs(task)];
  const model = resolveModel(task, effModel);
  if (model) args.push('--model', model);
  const effort = resolveEffort(task);
  if (effort) args.push('--effort', effort);
  if (task.permissionMode) args.push('--permission-mode', task.permissionMode);
  if (task.agent) args.push('--agent', task.agent);
  if (task.worktree) {
    // With a worktree root set, the board makes the worktree itself (see
    // prepareWorktree) and launches claude inside it.
    if (!worktreeRoot()) args.push('--worktree', `kanban-${task.id.slice(0, 8)}`);
    // The session lives INSIDE the worktree, so the parent repo's paths are
    // out of bounds — even a Read of the main checkout permission-blocks a
    // headless card. Whitelist the repo so acceptEdits cards can see it.
    if (task.cwd) args.push('--add-dir', task.cwd);
  }
  // The prompt is NOT on argv: it goes to the child's stdin (see
  // claude-spawn.js), which dodges Windows' 32767-char command-line cap and
  // means a prompt starting with '-' can't be misread as a flag.
  args.push('-p');
  return args;
}

// Where worktree cards live. Unset: `claude --worktree`, which always nests
// them inside the repo at <repo>/.claude/worktrees/<name> (the flag takes a
// name, not a path). Set: <root>/<repo-folder>/kanban-<id>, made by the board.
// The folder is named for the card, not the branch, because the agent picks
// its branch after the worktree exists.
function worktreeRoot() {
  const r = state.settings.worktreeRoot;
  return typeof r === 'string' ? r : '';
}

// Settings input: '' clears, a leading ~ is the home folder, anything else
// must be an absolute path.
function normalizeWorktreeRoot(value) {
  let v = String(value || '').trim();
  if (!v) return '';
  if (v === '~' || v.startsWith('~/') || v.startsWith('~\\')) v = path.join(os.homedir(), v.slice(1));
  // Named the way Settings labels it: the message is shown to the person as is.
  if (!path.isAbsolute(v)) throw new Error('Worktree folder must be a full path, such as E:\\Git\\.worktrees or ~/Code/.worktrees');
  return path.normalize(v);
}

// The local branch a new worktree forks from: the default branch the
// pre-launch sync just fast-forwarded, else origin's copy, else HEAD.
async function worktreeBase(cwd) {
  const head = await prflow.run('git', ['symbolic-ref', 'refs/remotes/origin/HEAD'], cwd, 5_000);
  const name = head.ok && head.out ? head.out.replace('refs/remotes/origin/', '') : '';
  if (!name) return 'HEAD';
  const local = await prflow.run('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], cwd, 5_000);
  return local.ok && local.out ? name : `origin/${name}`;
}

// claude --worktree copies the untracked files named in .worktreeinclude
// (.env.local, say) into each new worktree. The board's own worktrees do the
// same, so the setting does not change what a card can see. Symlinks and
// anything resolving outside the worktree are skipped.
async function copyWorktreeInclude(repoTop, dir) {
  const list = path.join(repoTop, '.worktreeinclude');
  if (!fs.existsSync(list)) return [];
  const res = await prflow.run('git', ['ls-files', '--others', '--ignored', `--exclude-from=${list}`], repoTop, 30_000);
  if (!res.ok || !res.out) return [];
  const copied = [];
  for (const rel of res.out.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const from = path.join(repoTop, rel);
    const to = path.resolve(dir, rel);
    if (path.relative(dir, to).startsWith('..')) continue;
    try {
      if (fs.lstatSync(from).isSymbolicLink()) continue;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      copied.push(rel);
    } catch {}
  }
  return copied;
}

// Make (or find) the card's worktree under the worktree root. A retry or a
// follow-up reuses the card's existing worktree wherever it lives, including
// one claude --worktree made before the setting was turned on. The branch is
// named worktree-kanban-<id>, the same as claude's, so merge cleanup treats
// both kinds alike. Throws with git's reason on failure.
async function prepareWorktree(task) {
  const name = `kanban-${task.id.slice(0, 8)}`;
  const existing = await prflow.findWorktree(task.cwd, name);
  if (existing && existing.path) return existing.path;
  const top = await prflow.run('git', ['rev-parse', '--show-toplevel'], task.cwd, 5_000);
  if (!top.ok || !top.out) throw new Error(`${task.cwd} is not inside a git repository`);
  const repoTop = path.resolve(top.out);
  const dir = path.join(worktreeRoot(), path.basename(repoTop), name);
  const branch = `worktree-${name}`;
  const has = await prflow.run('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], task.cwd, 5_000);
  const base = has.ok && has.out ? null : await worktreeBase(task.cwd);
  const add = base
    ? await prflow.run('git', ['worktree', 'add', '-b', branch, dir, base], task.cwd, 120_000)
    : await prflow.run('git', ['worktree', 'add', dir, branch], task.cwd, 120_000);
  if (!add.ok) throw new Error(`git worktree add failed: ${add.err.slice(0, 300)}`);
  const copied = await copyWorktreeInclude(repoTop, dir);
  const extra = copied.length ? `, copied ${copied.length} file(s) from .worktreeinclude` : '';
  appendTranscript(task.id, { kind: 'init', text: `worktree ${dir} on ${branch}${base ? ` from ${base}` : ''}${extra}` });
  return dir;
}

// A launch that could not start: the card goes to Review with the reason.
function launchFailed(task, text) {
  starting.delete(task.id);
  setStatus(task, 'review', { sendBack: false });
  task.error = `Failed to launch: ${text}`;
  errlog.capture('launch-failed', { taskId: task.id, taskTitle: task.title, text: task.error });
  save();
  broadcast({ type: 'task', task });
  pumpQueue();
}

// A worktree card's launch forks off the LOCAL default branch. If a parent
// card's PR merged since this machine last fetched, local main is stale and
// the child worktree silently misses the parent's just-merged code. Fast-
// forward local <default> from origin right before launch closes that
// window. No-ops quietly when offline (timeout) or when local isn't a plain
// repo; logs one line only when it actually moved the ref, skipped a dirty
// checkout, or found local diverged from origin.
//
// git refuses a plain `fetch <refspec>` into whichever branch is currently
// checked out ("refusing to fetch into branch ... checked out at ..."), so
// when the default branch IS the checkout, this uses `pull --ff-only`
// instead (only when the tree is clean); otherwise it fetches straight into
// the ref, refusing (not force-clobbering) on divergence.
async function syncDefaultBranch(task) {
  if (!task.worktree || !task.cwd) return;
  const isRepo = await prflow.run('git', ['rev-parse', '--is-inside-work-tree'], task.cwd, 5_000);
  if (!isRepo.ok) return;
  const head = await prflow.run('git', ['symbolic-ref', 'refs/remotes/origin/HEAD'], task.cwd, 5_000);
  const branch = head.ok && head.out ? head.out.replace('refs/remotes/origin/', '') : 'main';
  const current = await prflow.run('git', ['branch', '--show-current'], task.cwd, 5_000);
  const checkedOut = current.ok && current.out === branch;

  const before = await prflow.run('git', ['rev-parse', `refs/heads/${branch}`], task.cwd, 5_000);
  let fetch;
  if (checkedOut) {
    const status = await prflow.run('git', ['status', '--porcelain'], task.cwd, 5_000);
    if (status.ok && status.out) {
      appendTranscript(task.id, { kind: 'init', text: `tree dirty — skipped base sync of ${branch} before launch` });
      return;
    }
    fetch = await prflow.run('git', ['pull', '--ff-only', 'origin', branch], task.cwd, 10_000);
  } else {
    fetch = await prflow.run('git', ['fetch', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], task.cwd, 10_000);
  }

  if (fetch.ok) {
    const after = await prflow.run('git', ['rev-parse', `refs/heads/${branch}`], task.cwd, 5_000);
    if (before.ok && after.ok && before.out !== after.out) {
      appendTranscript(task.id, {
        kind: 'init',
        text: `synced local ${branch} ${before.out.slice(0, 7)} → ${after.out.slice(0, 7)} from origin before launch`,
      });
    }
  } else if (/non-fast-forward|fetch first|rejected|refusing to fetch/i.test(fetch.err)) {
    appendTranscript(task.id, {
      kind: 'init',
      text: `local ${branch} has diverged from origin — skipped fast-forward sync before launch`,
    });
  }
}

// Most informative failure text for a non-zero exit. The CLI reports its own
// trouble on stdout (the result event) — "Not logged in · Please run /login"
// arrives that way, with stderr empty. Stamping "exited with code N" over it
// threw away the only text the authgate/cooldown/offline detectors match on,
// so a logged-out CLI failed cards one by one instead of pausing the board.
function exitError(stderr, prior, resultText, code) {
  return String((stderr || '').trim() || prior || resultText || `claude exited with code ${code}`).slice(-2000);
}

function slotsFree() {
  return running.size + starting.size < (state.settings.maxConcurrent || 2);
}

// Next launchable card: queued, all deps done, every uses: contract published,
// cards from an already-in-progress group preferred over a fresh group,
// highest priority first, then
// FIFO (state.tasks is newest-first, so walk from the end for oldest-first).
// The group-progress set is precomputed once per call — groupHasProgress was
// O(n) per comparison, making this loop O(n²) on big boards.
//
// Groups used to be a hard lane (at most one running member at a time), which
// meant an imported batch — `queue: true` launches its whole first wave at
// once, ignoring the lane — ran its opening cards in parallel and then every
// card after that one at a time, including unrelated follow-ups sharing the
// group. Dropping the exclusion lets a group use as many of the board's
// maxConcurrent slots as are free; anything that must run in sequence within
// a group already has an explicit `after:` chain (lib/deps.js), which this
// never overrode anyway.
function nextRunnable(latest) {
  const progressGroups = new Set();
  for (const t of state.tasks) {
    if (t.group && (t.status === 'running' || t.status === 'review' || t.status === 'done')) {
      progressGroups.add(t.group);
    }
  }
  let best = null;
  for (let i = state.tasks.length - 1; i >= 0; i--) {
    const t = state.tasks[i];
    if (t.status !== 'queued') continue;
    if (!deps.ready(t, latest)) continue;
    if (!best) {
      best = t;
      continue;
    }
    const tProgress = t.group ? progressGroups.has(t.group) : false;
    const bestProgress = best.group ? progressGroups.has(best.group) : false;
    if (tProgress !== bestProgress) {
      if (tProgress) best = t;
      continue;
    }
    if ((t.priority || 0) > (best.priority || 0)) best = t;
  }
  return best;
}

// A queued card held behind a review-status (or backlog) dep means a human
// verdict — or simply queuing the dep — is the critical path; bubble that up
// instead of letting it sit buried in a transcript. Notifies once per landing
// (dedupe key: dep status + the finishedAt it notified for, so a re-run or a
// status change renotifies).
function notifyBlocker(dep) {
  const prUnshipped = deps.prUnshipped(dep);
  if (dep.status !== 'review' && dep.status !== 'backlog' && !prUnshipped) return;
  const key = `${dep.status}:${dep.finishedAt || 'none'}`;
  if (dep.blockNotifiedFor === key) return;
  const waiting = deps.dependentsOf(dep.id).filter((t) => t.status === 'queued');
  if (!waiting.length) return;
  dep.blockNotifiedFor = key;
  touch(dep); // save-only mutation — no type:'task' broadcast stamps this one
  save();
  const names = waiting.map((t) => `"${t.title}"`).join(', ');
  const action = prUnshipped
    ? 'merge its PR'
    : dep.status === 'backlog'
    ? 'queue or run it'
    : dep.error
    ? 'it needs a fix or re-run'
    : dep.prUrl ? 'merge its PR (or approve the card)' : 'approve or reject it';
  notify(
    'Kungfu Kanban — your verdict is the bottleneck 🖐',
    `"${dep.title}" holds up ${waiting.length} queued card${waiting.length > 1 ? 's' : ''} (${names}) — ${action} to release`,
    dep.prUrl || undefined
  );
}

// A finished group (every remaining member done — an archived member is done
// by definition, it just isn't in state.tasks anymore to check) gets exactly
// one ping, stamped on its last-finished member so a later pump can't re-fire.
function notifyGroupCompletions() {
  const byGroup = new Map();
  for (const t of state.tasks) {
    if (!t.group) continue;
    if (!byGroup.has(t.group)) byGroup.set(t.group, []);
    byGroup.get(t.group).push(t);
  }
  for (const [group, members] of byGroup) {
    if (members.some((t) => t.status !== 'done' || t.groupNotified)) continue;
    let last = members[0];
    for (const t of members) {
      if (Date.parse(t.finishedAt || 0) > Date.parse(last.finishedAt || 0)) last = t;
    }
    last.groupNotified = true;
    touch(last); // save-only mutation — no type:'task' broadcast stamps this one
    save();
    notify('Kungfu Kanban — group complete', `Group complete — ${group}: ${members.length}/${members.length} done ✓`);
  }
}

// Fill every free slot. Dep-blocked cards stay queued; they get their chance
// on the next pump (every finish, ship, delete, and the minute sweep pump).
function pumpQueue() {
  // Bottleneck sweep first — cheap (flag-deduped) and runs even in cooldown.
  for (const t of state.tasks) {
    if (t.status !== 'queued') continue;
    for (const d of deps.unmet(t)) notifyBlocker(d);
  }
  notifyGroupCompletions();
  const tried = new Set(); // a card re-parked mid-loop must not spin us
  // Shared by every readiness check in this pump, so the index is not re-read
  // for each queued card. A publish pumps again, so no card is left stranded.
  const latest = deps.latestVersions();
  while (!cooldown.active() && !offline.active() && !budget.active() && !authgate.active() && slotsFree()) {
    const next = nextRunnable(latest);
    if (!next || tried.has(next.id)) return;
    tried.add(next.id);
    if (next.pendingFollowUp) startResume(next);
    else startTask(next.id);
  }
}

function queueTask(task, opts) {
  setStatus(task, 'queued', opts);
  save();
  broadcast({ type: 'task', task });
  // A card queued into an active cooldown has nothing running to hold an
  // assertion — keep the Mac up so the reset timer can fire and relaunch it.
  if (cooldown.active()) awake.holdUntil(cooldown.until() + 60_000);
}

// Why a manual ▶ Run parked the card instead of launching it. Pressing Run and
// watching nothing happen reads as a broken button; every refusal owes the
// human a sentence.
function startBlockedReason() {
  if (cooldown.active()) return 'subscription limits are cooling down';
  if (offline.active()) return 'the connection is down';
  if (budget.active()) return 'the usage budget for this window is spent';
  return `all ${state.settings.maxConcurrent || 2} run slots are busy`;
}

// Resolve and record the contracts a launch is built against. contractsUsed is
// rewritten on every launch so a re-run records what that run got. A failure
// parks the card in review with the reason instead of launching without them.
function resolveContracts(task) {
  try {
    const used = deps.resolveUses(task);
    task.contractsUsed = used.map(({ name, version, sha256 }) => ({ name, version, sha256 }));
    return used;
  } catch (e) {
    setStatus(task, 'review', { sendBack: false });
    task.error = `Failed to launch: ${e.message}`;
    errlog.capture('launch-failed', { taskId: task.id, taskTitle: task.title, text: task.error });
    save();
    broadcast({ type: 'task', task });
    return null;
  }
}

function startTask(id) {
  const task = getTask(id);
  if (!task || running.has(id) || starting.has(id) || task.status === 'running' || task.status === 'stopping') {
    return { error: 'not startable' };
  }

  // Deliberately no group-lane check here: the lane only gates nextRunnable's
  // queue auto-fill. A human pressing run on a group card launches it right
  // away when slots allow — manual intent beats the lane.

  // Unmet dependencies park the card in Queued; pumpQueue launches it when
  // the last prerequisite ships. Running it would hit the very wall the dep
  // declares (that's the burn prose "stop if X hasn't merged" guards caused).
  // A `uses:` contract that does not exist yet parks it the same way; the
  // publish that creates it pumps the queue.
  const waiting = deps.unmet(task);
  const waitingUses = deps.unmetUses(task);
  if (waiting.length || waitingUses.length) {
    queueTask(task);
    const titles = [
      ...waiting.map((d) => d.title),
      ...waitingUses.map((u) => `contract ${u.name}${u.version ? ` v${u.version}` : ''}`),
    ];
    return { queued: true, waitingOn: titles, reason: `waits on ${titles.join(' · ')}` };
  }

  if (cooldown.active() || offline.active() || budget.active() || !slotsFree()) {
    queueTask(task);
    return {
      queued: true,
      cooldown: cooldown.active(),
      offline: offline.active(),
      budget: budget.active(),
      reason: startBlockedReason(),
    };
  }

  // A pending follow-up means this card already has a session waiting for
  // its extra instructions — pressing ▶ Run here must resume it, the same as
  // pumpQueue would, instead of discarding the follow-up and starting over.
  if (task.pendingFollowUp) {
    startResume(task);
    return { started: true };
  }

  const used = resolveContracts(task);
  if (!used) return { error: task.error };

  setStatus(task, 'running');
  task.startedAt = new Date().toISOString();
  task.error = null;
  task.permissionBlocked = null;
  task.resultText = null;
  task.stats = null;
  task.ctxTokens = null;
  task.liveOut = 0;
  task.prAdoptMisses = null; // a fresh run may open the PR the last one didn't
  clearTranscript(id);
  save();
  jev.shadowRoute(task); // records a would-be model pick only; never awaited
  const eff = models.effective(task.model);
  if (eff !== task.model) {
    appendTranscript(id, { kind: 'init', text: `model fallback: ${task.model} is cooling — running on ${eff}` });
  }
  const args = buildArgs(task, eff);
  const prompt = buildPrompt(task, used);
  const cwd = task.cwd || process.env.HOME;
  starting.add(id); // hold the slot across the pre-launch fetch below
  syncDefaultBranch(task)
    .catch(() => {})
    .then(() => (task.worktree && worktreeRoot() ? prepareWorktree(task) : cwd))
    .then(
      (runCwd) => {
        starting.delete(id);
        launch(task, args, runCwd, prompt);
      },
      (e) => launchFailed(task, e.message),
    );
  return { started: true };
}

// Follow-up: additional instructions for a card that already ran, resumed in
// the SAME session so the agent keeps its context. Queued like any run.
//
// `opts.count: false` is for the board's own resumes (the PR watcher fixing red
// CI): only a human or the Sensei asking for more work is a follow-up in the
// flow numbers. The count is taken when the resume actually starts, so a card
// that is dragged or deleted while parked never counts one it didn't get.
//
// `opts.queue: true` (the HTTP route) holds a follow-up sent while the card
// runs and delivers it when the run ends; without it a running card refuses.
// The board's own callers (CI fixer, Sensei) keep the refusal: they retry on
// their next pass, and queuing would stack a fix per pass.
function followUp(id, message, opts = {}) {
  const task = getTask(id);
  if (!task) return { error: 'not found' };
  if (isRunning(id) || task.status === 'running' || task.status === 'stopping') {
    if (!opts.queue) return { error: 'task is running' };
    return queueWhileRunning(task, message, opts);
  }
  if (!task.sessionId) return { error: 'no session to resume — run the card first' };
  // A second follow-up before the first one launched used to overwrite it.
  const text = String(message).slice(0, 10_000);
  task.pendingFollowUp = task.pendingFollowUp ? `${task.pendingFollowUp}\n\n${text}` : text;
  task.pendingFollowUpCounts = opts.count === false && !task.pendingFollowUpCounts ? null : true;
  // Human-initiated, like the Run button — so when ONLY the auth gate is up,
  // start directly instead of parking behind the gated pump: the follow-up is
  // a probe, and its clean finish clears the gate after `claude /login`.
  if (authgate.active() && !cooldown.active() && !offline.active() && !budget.active() && slotsFree()) {
    startResume(task);
    return { started: true };
  }
  queueTask(task, { sendBack: false });
  pumpQueue();
  return { queued: true };
}

const MAX_QUEUED_FOLLOWUPS = 10;

// Hold a follow-up for a running card. The lead used to get a 409 and have to
// poll and resend. Shown on the card until it is delivered or cleared.
function queueWhileRunning(task, message, opts) {
  const q = Array.isArray(task.queuedFollowUps) ? task.queuedFollowUps : [];
  if (q.length >= MAX_QUEUED_FOLLOWUPS) return { error: `${MAX_QUEUED_FOLLOWUPS} follow-ups are already queued for this run` };
  q.push({ message: String(message).slice(0, 10_000), at: new Date().toISOString(), counts: opts.count !== false });
  task.queuedFollowUps = q;
  appendTranscript(task.id, { kind: 'init', text: `follow-up queued (${q.length}), sent when this run ends` });
  save();
  broadcast({ type: 'task', task });
  return { queued: true, afterRun: true, waiting: q.length };
}

// A run ended: send what was queued during it as one follow-up, oldest first.
// A card a cooldown or fallback re-parked never reaches here, so its queue
// waits for the run that actually finishes.
function deliverQueuedFollowUps(task) {
  const q = task.queuedFollowUps;
  if (!Array.isArray(q) || !q.length || isRunning(task.id)) return;
  task.queuedFollowUps = null; // null, not delete: slim SSE payloads merge, so a missing field would linger client-side
  const res = followUp(task.id, q.map((x) => x.message).join('\n\n'), { count: q.some((x) => x.counts) ? undefined : false });
  if (res.error) {
    task.queuedFollowUps = q; // kept on the card, visible, for a human to resend or clear
    appendTranscript(task.id, { kind: 'error', text: `queued follow-up not sent: ${res.error}` });
  }
  save();
  broadcast({ type: 'task', task });
}

function clearQueuedFollowUps(id) {
  const task = getTask(id);
  if (!task) return { error: 'not found' };
  const n = (task.queuedFollowUps || []).length;
  task.queuedFollowUps = null; // null, not delete: slim SSE payloads merge, so a missing field would linger client-side
  save();
  broadcast({ type: 'task', task });
  return { cleared: n };
}

async function startResume(task) {
  if (running.has(task.id) || starting.has(task.id)) return;
  const used = resolveContracts(task);
  if (!used) return;
  starting.add(task.id); // holds the slot across the awaits below
  const message = task.pendingFollowUp;
  task.pendingFollowUp = null;
  if (task.pendingFollowUpCounts) countFollowUp(task);
  task.pendingFollowUpCounts = null;
  setStatus(task, 'running', { sendBack: false }); // a follow-up is not also a send-back
  task.startedAt = new Date().toISOString();
  task.error = null;
  task.permissionBlocked = null;
  // Same clear a fresh run does. exitError() falls back to resultText when a
  // run dies with no stderr and no result event, so leaving the PREVIOUS run's
  // success prose here would stamp it as this run's error — and that text goes
  // to the cooldown/offline detectors, which can freeze the whole board on
  // words like "rate limit" that merely appeared in a summary.
  task.resultText = null;
  // Keep the card's prompt honest for Sensei reviews and retries.
  task.prompt = `${task.prompt}\n\n## Follow-up\n${message}`;
  save();

  // Resume inside the original worktree when there is one.
  let cwd = task.cwd || process.env.HOME;
  if (task.worktree) {
    try {
      const wt = await prflow.findWorktree(task.cwd, `kanban-${task.id.slice(0, 8)}`);
      if (wt) cwd = wt.path;
    } catch {}
  }

  appendTranscript(task.id, { kind: 'user', text: message });
  broadcast({ type: 'output', taskId: task.id, entry: { kind: 'user', text: message } });

  // mcpArgs on resume too: a follow-up is a new process and would otherwise
  // load every connector again.
  const args = ['-r', task.sessionId, '--output-format', 'stream-json', '--verbose', ...mcpArgs(task)];
  // Honor the card's (possibly just-changed) model/effort on resume too —
  // through the same fallback-ladder + board-default resolution as a fresh run.
  const model = resolveModel(task, models.effective(task.model));
  if (model) args.push('--model', model);
  const effort = resolveEffort(task);
  if (effort) args.push('--effort', effort);
  if (task.permissionMode) args.push('--permission-mode', task.permissionMode);
  if (task.worktree && task.cwd) args.push('--add-dir', task.cwd); // parent repo stays visible on resume
  args.push('-p'); // the message rides stdin — see buildArgs
  // The resumed session already holds the original prompt, but an unpinned use
  // may have moved on since, so the follow-up carries the versions recorded above.
  const block = contractsBlock(used);
  launch(task, args, cwd, block ? `${message}\n\n${block}` : message);
}

// Shared spawn + stream + close plumbing for fresh runs and follow-ups.
// spawnClaude never throws: a synchronous spawn failure arrives as the child's
// 'error' event, which the handler below turns into a launch-failed card.
function launch(task, args, cwd, prompt) {
  const id = task.id;
  task.runCwd = cwd; // where the session actually lives — claude -r is per-directory
  save();

  const env = subEnv();

  const child = spawnClaude(args, prompt, { cwd, env });
  starting.delete(id);
  running.set(id, child);
  awake.hold(child.pid); // no Mac sleep while this agent runs
  broadcast({ type: 'task', task });

  // A wedged claude process (network stall, hung MCP) would otherwise occupy
  // a concurrency slot and hold its no-sleep assertion forever. maxRunMinutes
  // 0 disables the watchdog entirely.
  const maxRunMinutes = state.settings.maxRunMinutes ?? 120;
  let watchdog = null;
  if (maxRunMinutes > 0) {
    watchdog = setTimeout(() => {
      task.watchdogMinutes = maxRunMinutes;
      stopTask(id);
    }, maxRunMinutes * 60_000);
  }

  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let evt;
      try {
        evt = JSON.parse(line);
      } catch {
        continue;
      }
      handleEvent(task, evt);
    }
  });

  let stderr = '';
  child.stderr.on('data', (c) => {
    stderr += c.toString();
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });

  let spawnErr = null;

  // A dev server the agent started and never stopped holds the worktree and a
  // port until the merge. Reap it before the slot frees: while the card still
  // counts as running, nothing else can launch into this worktree and have its
  // own processes caught by the scan.
  child.on('close', (code) => {
    clearTimeout(watchdog);
    if (spawnErr || !task.worktree) return onClose(code);
    reapWorktree(task).finally(() => onClose(code));
  });

  function onClose(code) {
    running.delete(id);
    teleAt.delete(id);
    lastAssistantText.delete(id);
    clearTimeout(watchdog);
    flushTranscripts(id); // no transcript tail lost past this point
    if (spawnErr) return; // 'error' already ran the launch-failed finish path
    const t = getTask(id);
    if (!t) return pumpQueue();
    t.finishedAt = new Date().toISOString();
    const stopped = t.status === 'stopping';
    setStatus(t, 'review');
    if (stopped) {
      t.error = t.watchdogMinutes ? `stopped by watchdog after ${t.watchdogMinutes} min` : 'Stopped by user';
      t.watchdogMinutes = null;
    } else if (code !== 0) t.error = exitError(stderr, t.error, t.resultText, code);

    // Model-specific cap/outage? Block that model and retry on the next down.
    // A permission-blocked run is never a model outage — and its error embeds
    // the denied command verbatim, which could otherwise false-match here.
    if (!stopped && !t.permissionBlocked && t.error && models.detect(t.error)) {
      const next = models.fallbackFor(t, t.error);
      if (next) {
        appendTranscript(id, { kind: 'init', text: `model fallback: ${t.modelUsed || t.model} unavailable — requeued on ${next}` });
        broadcast({ type: 'output', taskId: id, entry: { kind: 'init', text: `model fallback → ${next}` } });
        t.error = null;
        queueTask(t, { repark: true });
        pumpQueue();
        return;
      } // nowhere lower to go: fall through to the cooldown check
    }

    // Subscription limit? Trip the cooldown and requeue instead of failing.
    // Same guard: a blocked card must not masquerade as a subscription limit
    // (its error carries the denied command text) and re-arm a board-wide freeze.
    if (!stopped && !t.permissionBlocked && t.error && cooldown.detect(t.error)) {
      cooldown.hit(t.error);
      t.error = null;
      queueTask(t, { repark: true }); // waits out the cooldown, relaunches via pumpQueue
      return;
    }

    // Lost internet? Requeue instead of failing — but only after a live probe
    // confirms the outage, because a card whose own work hit a connection
    // error (a dead localhost server in its tests, say) matches the same
    // patterns and must fail normally, not loop forever.
    if (!stopped && !t.permissionBlocked && t.error && offline.detect(t.error)) {
      const errText = t.error;
      offline.probe().then((down) => {
        if (down) {
          offline.hit(errText);
          appendTranscript(id, { kind: 'init', text: 'internet connection lost — card requeued; relaunches when back online' });
          broadcast({ type: 'output', taskId: id, entry: { kind: 'init', text: 'offline — requeued until the connection returns' } });
          t.error = null;
          queueTask(t, { repark: true });
        } else {
          settle();
        }
      });
      return;
    }

    // Logged-out CLI? Trip the auth gate and requeue — the card isn't at
    // fault, and every launch would fail the same way until `claude /login`.
    // Manual runs stay allowed (they're the probe that clears the gate).
    if (!stopped && !t.permissionBlocked && t.error && authgate.detect(t.error)) {
      authgate.hit(t.error);
      appendTranscript(id, { kind: 'init', text: 'Claude CLI not logged in — card requeued; run `claude /login`, then launch any card to resume' });
      broadcast({ type: 'output', taskId: id, entry: { kind: 'init', text: 'not logged in — requeued until you `claude /login`' } });
      t.error = null;
      queueTask(t, { repark: true });
      return;
    }

    settle();

    // Error tracker: a deliberate stop is not an error; everything else either
    // logs (permission block / failed run) or clears this card's earlier
    // run-level entries (the clean finish IS the fix).
    function settle() {
      if (!stopped) {
        if (t.error && t.permissionBlocked) {
          const head = t.permissionBlocked[0] || 'a tool';
          const more = t.permissionBlocked.length > 1 ? ` (+${t.permissionBlocked.length - 1} more)` : '';
          errlog.capture('permission', {
            taskId: t.id, taskTitle: t.title,
            text: `blocked at ${t.permissionMode || 'acceptEdits'}: ${head}${more}`,
            detail: t.permissionBlocked.join('\n'),
          });
        } else if (t.error) {
          errlog.capture('run-failed', { taskId: t.id, taskTitle: t.title, text: t.error });
        } else {
          errlog.resolveTask(t.id, ['permission', 'run-failed', 'launch-failed']);
          authgate.clear(); // a clean finish proves the CLI is logged in
        }
      }

      save();
      broadcast({ type: 'task', task: t });
      pumpQueue();
      if (stopped) return deliverQueuedFollowUps(t); // deliberate stop: no notification, no manager review
      // The agent's assertion died with its pid, but finalize (PR push) and the
      // Sensei handoff still run — bridge them so the last card's exit doesn't
      // let the Mac sleep mid-push. The Sensei's own run holds its own pid.
      awake.holdUntil(Date.now() + 5 * 60_000);
      // Queued follow-ups go after the PR flow, which works in the same worktree.
      finalize(t).finally(() => {
        onFinish(t);
        deliverQueuedFollowUps(t);
      });
    }
  }

  child.on('error', (err) => {
    spawnErr = err;
    running.delete(id);
    clearTimeout(watchdog);
    flushTranscripts(id); // no transcript tail lost past this point
    setStatus(task, 'review');
    task.error = `Failed to launch claude CLI: ${err.message}`;
    errlog.capture('launch-failed', { taskId: id, taskTitle: task.title, text: task.error });
    save();
    broadcast({ type: 'task', task });
    pumpQueue();
  });
}

// Cap on any single transcript/SSE entry. One verbose assistant message used
// to ship a multi-hundred-KB frame to every SSE client (and append the same
// to disk); 20KB keeps frames lean while preserving plenty of context. The
// separate 50KB cap on task.resultText (the card field) is unchanged.
const ENTRY_TEXT_CAP = 20 * 1024;
function capEntryText(s) {
  return s.length > ENTRY_TEXT_CAP ? s.slice(0, ENTRY_TEXT_CAP) : s;
}

function handleEvent(task, evt) {
  let entry = null;

  if (evt.type === 'system' && evt.subtype === 'init') {
    task.sessionId = evt.session_id || null;
    task.modelUsed = evt.model || null;
    entry = { kind: 'init', text: `session ${evt.session_id || '?'} · model ${evt.model || '?'}` };
  } else if (evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
    for (const block of evt.message.content) {
      if (block.type === 'text' && block.text.trim()) {
        const text = capEntryText(block.text);
        lastAssistantText.set(task.id, text);
        appendTranscript(task.id, { kind: 'assistant', text });
        broadcast({ type: 'output', taskId: task.id, entry: { kind: 'assistant', text } });
      } else if (block.type === 'tool_use') {
        const summary = summarizeToolUse(block);
        appendTranscript(task.id, { kind: 'tool', text: summary });
        broadcast({ type: 'output', taskId: task.id, entry: { kind: 'tool', text: summary } });
      }
    }
    // Live session telemetry: context size ≈ everything the model just read;
    // liveOut accumulates output tokens across turns for the running badge.
    // Broadcast at most every 2s per task — every task event rebuilds the
    // whole board client-side, so chatty agents would make the UI churn.
    const u = evt.message.usage;
    if (u) {
      task.ctxTokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      task.liveOut = (task.liveOut || 0) + (u.output_tokens || 0);
      // Telemetry mutates the card on EVERY assistant event, but the
      // type:'task' broadcast is 2s-gated — the un-broadcast ticks need their
      // own v stamp so clients can dirty-check against what save() persists.
      touch(task);
      const nowMs = Date.now();
      if ((teleAt.get(task.id) || 0) + 2000 < nowMs) {
        teleAt.set(task.id, nowMs);
        broadcast({ type: 'task', task });
      }
    }
    save();
    return;
  } else if (evt.type === 'result') {
    task.resultText = (evt.result || '').slice(0, 50000);
    task.stats = {
      turns: evt.num_turns,
      durationMs: evt.duration_ms,
      costUsd: evt.total_cost_usd,
      inputTokens: evt.usage && evt.usage.input_tokens,
      outputTokens: evt.usage && evt.usage.output_tokens,
    };
    if (evt.is_error) task.error = (evt.result || 'errored').slice(0, 2000);
    // A headless run can end "successfully" having accomplished nothing because
    // a tool it needed was permission-blocked — a Bash command that must leave
    // the sandbox, a deny rule, or a mode that won't auto-approve Bash. The CLI
    // reports that as `permission_denials`; there is no interactive prompt to
    // satisfy, and a natural-language "yes" follow-up just re-hits the same wall
    // (an invisible loop that burns the subscription). Surface it as a blocked
    // card carrying the real remedy instead of a clean review.
    const denials = Array.isArray(evt.permission_denials) ? evt.permission_denials : [];
    // At bypassPermissions there is no mode left to raise: a denial can only
    // come from an explicit deny rule in .claude/settings.json — a deliberate
    // user guardrail the agent worked around or noted. Flagging the card
    // "blocked" would be a false alarm whose only remedy button (bypass &
    // re-run) re-hits the same rule forever. Note it in the transcript, move on.
    if (denials.length && task.permissionMode === 'bypassPermissions') {
      const note = `deny-rule denial (not a permission block): ${denials.map(summarizeDenial).join('; ').slice(0, 500)}`;
      appendTranscript(task.id, { kind: 'init', text: note });
      broadcast({ type: 'output', taskId: task.id, entry: { kind: 'init', text: note } });
    } else if (denials.length) {
      task.permissionBlocked = denials.map(summarizeDenial);
      const note = blockedMessage(task);
      // The block is the actionable root cause, so it leads task.error even when
      // the CLI also flagged is_error — that's what the manager snapshot reads,
      // and its anti-loop guidance keys off this text. The raw error, if any,
      // survives in resultText and the result transcript entry.
      task.error = note;
      appendTranscript(task.id, { kind: 'blocked', text: note });
      broadcast({ type: 'output', taskId: task.id, entry: { kind: 'blocked', text: note } });
    }
    const resultText = capEntryText(evt.result || '');
    if (resultText && resultText !== lastAssistantText.get(task.id)) {
      entry = { kind: 'result', text: resultText };
    } else {
      // No new visible entry, but resultText/stats/error still need to reach the UI.
      save();
      broadcast({ type: 'task', task });
    }
  }

  if (entry) {
    appendTranscript(task.id, entry);
    save();
    broadcast({ type: 'output', taskId: task.id, entry });
    broadcast({ type: 'task', task });
  }
}

// Post-run: open (or update) a PR for worktree cards that asked for one, then
// notify. Runs before onFinish so the manager's snapshot includes the PR URL.
async function finalize(task) {
  let prUrl = null;
  // Clean finishes only (a stopped run never reaches finalize). Before openPr so
  // the file is read while the worktree is certainly still there; publishTask
  // never throws and never fails the card, so the PR flow below always runs.
  if (!task.error && Array.isArray(task.publishes) && task.publishes.length) {
    if (task.worktree) {
      try {
        await publish.publishTask(task);
      } catch (e) {
        errlog.capture('publish', { taskId: task.id, taskTitle: task.title, text: `publish crashed: ${e.message}` });
      }
    } else {
      appendTranscript(task.id, { kind: 'init', text: 'publish: skipped, publishes only works on worktree cards' });
    }
  }
  // Errored cards (usually a permission block) still get their PR when the
  // branch has commits; openPr skips an empty branch itself. Without this a
  // card that did real work then hit one denied command never records a
  // prUrl, the watcher never sees a merge, and every `after:` dependant waits
  // forever. The error and flags stay put, so the card still lands in review.
  if (task.worktree && task.openPr) {
    try {
      prUrl = await prflow.openPr(task.id, broadcast, { committedOnly: !!task.error });
    } catch {}
  }
  if (task.error) notify('Kungfu Kanban — task failed', `✕ ${task.title}`);
  else notify('Kungfu Kanban — ready for review', `${task.title}${prUrl ? ' · PR opened' : ''}`, prUrl || task.prUrl);
}

function summarizeToolUse(block) {
  const input = block.input || {};
  const detail =
    input.command || input.file_path || input.pattern || input.url || input.prompt || input.skill || '';
  return `${block.name} ${String(detail).slice(0, 160)}`.trim();
}

// One blocked tool call → a short "Bash <command>" style label.
function summarizeDenial(d) {
  const input = (d && d.tool_input) || {};
  const detail = input.command || input.file_path || input.url || input.pattern || '';
  return `${(d && d.tool_name) || 'a tool'} ${String(detail).slice(0, 160)}`.trim();
}

// The actionable card error when a headless run was permission-blocked. The
// non-obvious part users hit: a card running on its own cannot ask, so a
// follow-up that says "yes" grants nothing. The levers are named in order of
// risk. It used to lead with bypassPermissions, the riskiest, and most blocked
// cards had finished their work and tripped on cleanup.
function blockedMessage(task) {
  const list = task.permissionBlocked || [];
  const head = list[0] || 'a tool';
  const more = list.length > 1 ? ` (+${list.length - 1} more)` : '';
  return (
    `Blocked on permission: the agent tried to run ${head}${more}, and this ` +
    `card's permission mode (${task.permissionMode || 'acceptEdits'}) refuses it. ` +
    `A card on its own cannot ask, so it stopped. ` +
    `If the work is otherwise done, send a follow-up telling it to finish without that command. ` +
    `Otherwise add an allow rule to .claude/settings.json or raise the card's ` +
    `Permissions, then re-run. A deny rule wins at every mode.`
  );
}

function stopTask(id) {
  const child = running.get(id);
  const task = getTask(id);
  if (!child || !task) return { error: 'not running' };
  setStatus(task, 'stopping');
  save();
  broadcast({ type: 'task', task });
  child.kill('SIGTERM');
  setTimeout(() => {
    if (running.has(id)) child.kill('SIGKILL');
  }, 5000);
  return { stopping: true };
}

// True from the moment a launch is committed (startTask/startResume added the
// id to `starting`, holding its slot across the pre-launch awaits) through to
// the child process actually exiting — not just while `running` holds a live
// pid. Callers (the /run and delete routes) use this to reject a second
// launch attempt with a clean 409 instead of racing startTask/startResume's
// own internal starting-set check, which would otherwise return a confusing
// 200 "not startable" for a launch that is simply still spinning up.
function isRunning(id) {
  return running.has(id) || starting.has(id);
}

// Server shutdown: SIGTERM every live child and label its card honestly so a
// restart never reads as a clean finish. No SIGKILL escalation like stopTask —
// the process exits right behind this, so there's no time left to wait for one.
function stopAll() {
  for (const [id, child] of running) {
    const task = getTask(id);
    if (task) {
      setStatus(task, 'review');
      task.error = 'interrupted by server restart';
      task.finishedAt = new Date().toISOString();
      task.interruptedRun = true; // resumeAfterRestart reads this at the next boot
      // Killing claude does not kill what it started (a dev server, say), and
      // there is no time to scan for those now. The next boot reaps them.
      if (task.worktree) task.reapPending = true;
      touch(task); // shutdown-stamped cards get no broadcast — persist their v
    }
    child.kill('SIGTERM');
  }
}

// Stop the processes a finished run left inside its worktree and say so on
// the card. Never throws. Goes through module.exports so tests can stub it.
async function reapWorktree(task) {
  let r;
  try {
    r = await module.exports.reapRun(task);
  } catch (e) {
    r = { notes: [], problems: [`process reap crashed: ${e && e.message}`] };
  }
  for (const n of r.notes) appendTranscript(task.id, { kind: 'init', text: `end of run: ${n}` });
  if (r.problems.length) {
    const text = `end of run: ${r.problems.join(' | ')}`;
    appendTranscript(task.id, { kind: 'error', text });
    errlog.capture('cleanup', { taskId: task.id, taskTitle: task.title, text });
  }
  if (task.reapPending) {
    delete task.reapPending;
    touch(task);
    save();
  }
}

function defaultReapRun(task) {
  return wtcleanup.reapRun(task, { terminals: require('./pty').list() });
}

// Boot: cards a restart or crash interrupted (stopAll above, or the store's
// boot sweep) may have left dev servers behind with no card run to reap them.
function reapInterrupted() {
  return Promise.all(state.tasks.filter((t) => t.reapPending && !isRunning(t.id)).map(reapWorktree));
}

const RESUME_NOTE =
  'The board restarted and cut your last run short. Check `git status` and what you had done so far, ' +
  'then carry on with the task from where you stopped.';

// Boot, after a restart or crash. Cards whose run the restart cut short
// resume their own session when settings.resumeInterrupted is on (off by
// default: a resume spends a run). Follow-ups queued during a cut-short run
// are delivered either way, since someone asked for them. The flag is cleared
// on every boot, so turning the setting on later never resumes old cards.
function resumeAfterRestart() {
  for (const t of [...state.tasks]) {
    const cut = !!t.interruptedRun;
    if (cut) {
      delete t.interruptedRun;
      touch(t);
    }
    if (isRunning(t.id)) continue;
    if (cut && state.settings.resumeInterrupted === true && t.sessionId) {
      appendTranscript(t.id, { kind: 'init', text: 'board restarted mid-run: resuming the session (resumeInterrupted is on)' });
      followUp(t.id, RESUME_NOTE, { count: false });
    }
    if (Array.isArray(t.queuedFollowUps) && t.queuedFollowUps.length) deliverQueuedFollowUps(t);
  }
  save();
}

module.exports = {
  exitError, startTask, stopTask, stopAll, followUp, isRunning, setOnFinish, pumpQueue, nextRunnable,
  notifyGroupCompletions, buildPrompt, buildArgs, handleEvent, finalize, setPythonProbe,
  reapRun: defaultReapRun, reapInterrupted, normalizeWorktreeRoot, prepareWorktree,
  clearQueuedFollowUps, resumeAfterRestart, RESUME_NOTE,
};
