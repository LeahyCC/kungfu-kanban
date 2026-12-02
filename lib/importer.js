// Markdown → cards. Two shapes, auto-detected:
//   1. Sections: every "## Heading" becomes a card — heading is the title,
//      leading "key: value" lines are field overrides, an "### Acceptance"
//      subsection becomes acceptance criteria, the rest is the prompt.
//   2. Checklist: no "##" headings → every unchecked "- [ ] item" is a card.
// Optional frontmatter sets file-wide defaults for any card field.
// Sources: POST /api/import (paste/upload) and the data/inbox/ watch folder.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { state, save, DATA_DIR } = require('./store');
const { broadcast, subEnv } = require('./bus');
const publishLib = require('./publish');

const MODELS = ['default', 'fable', 'opus', 'sonnet', 'haiku'];
const EFFORTS = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];
const PERMS = ['acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions'];

const INBOX = path.join(DATA_DIR, 'inbox');
const IMPORTED = path.join(INBOX, 'imported');
fs.mkdirSync(IMPORTED, { recursive: true });

const truthy = (v) => /^(true|yes|y|1|on)$/i.test(String(v).trim());

// A relative path (./, ../, ~/) or a POSIX absolute path (leading /) is
// already covered by the [./~] class below. Windows adds two more shapes:
// a drive letter ("C:\..." or "C:/...") and a UNC share ("\\server\share"
// or "//server/share").
const WIN_OR_UNC_CWD = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/;

// parseField's answer for a known key whose value is unusable. Not null, so a
// header block keeps going past it (parseSection), but it sets nothing.
const BAD = Object.freeze({});

// Accepts one "key: value" line; returns a partial card field, BAD for a known
// key with an unusable value, or null for a key this format doesn't have.
// `warn` (optional) is called as warn(value, reason, key) for a bad value, so
// the caller can report it instead of the value silently evaporating into "use
// the board default". The cwd keys warn with no reason (their own message).
function parseField(key, value, warn) {
  const k = key.toLowerCase().replace(/[\s_-]/g, '');
  const v = value.trim();
  // An empty value is just a blank setting: skip it quietly.
  const bad = (reason) => {
    if (warn && v) warn(v, reason, key.trim().toLowerCase());
    return BAD;
  };
  switch (k) {
    case 'cwd': case 'dir': case 'directory': case 'repo': {
      if (/^[./~]/.test(v) || WIN_OR_UNC_CWD.test(v)) {
        // The rest of the app treats cwd as a POSIX-style string (path.join,
        // git args, etc.) — normalise Windows backslashes once, here, so
        // nothing downstream has to special-case them.
        return { cwd: v.replace(/\\/g, '/') };
      }
      if (warn) warn(v);
      return BAD;
    }
    case 'model':
      return MODELS.includes(v.toLowerCase()) ? { model: v.toLowerCase() } : bad(`expected one of ${MODELS.join(', ')}`);
    case 'effort':
      return EFFORTS.includes(v.toLowerCase()) ? { effort: v.toLowerCase() } : bad(`expected one of ${EFFORTS.join(', ')}`);
    case 'permissions': case 'permissionmode': case 'perms': {
      const hit = PERMS.find((p) => p.toLowerCase() === v.toLowerCase());
      return hit ? { permissionMode: hit } : bad(`expected one of ${PERMS.join(', ')}`);
    }
    case 'priority': {
      const n = parseInt(v, 10);
      return Number.isInteger(n) ? { priority: Math.max(0, Math.min(3, n)) } : bad('expected a number 0-3');
    }
    case 'worktree':
      return { worktree: truthy(v) };
    case 'openpr': case 'pr':
      return { openPr: truthy(v) };
    case 'agent':
      return v ? { agent: v } : BAD;
    // Cards run without MCP connectors; `mcp: true` loads them for this card.
    case 'mcp': case 'connectors':
      return { mcp: truthy(v) };
    case 'skills':
      return { skills: v.split(',').map((s) => s.trim()).filter(Boolean) };
    case 'acceptance': case 'acceptancecriteria': case 'criteria':
      return v ? { acceptanceCriteria: v } : BAD;
    case 'group': case 'batch':
      return v ? { group: v.slice(0, 60) } : BAD;
    case 'issue': case 'issuenumber': {
      const n = parseInt(String(v).replace(/^#/, ''), 10);
      return Number.isInteger(n) && n > 0 ? { issueNumber: n } : bad('expected an issue number like 42 or #42');
    }
    // PR base branch (e.g. "staging" for repos whose branch guards reject
    // PRs straight into main); prflow uses it, PR-watch flags drift from it.
    case 'base': case 'prbase': case 'basebranch':
      return /^[\w./-]+$/.test(v) ? { prBaseBranch: v } : bad('not a branch name');
    // One prerequisite per line (titles may contain commas); repeat the line
    // for several. Resolved to card ids in createCards.
    case 'after': case 'deps': case 'dependson': case 'needs':
      return v ? { depTitles: [v] } : BAD;
    // One published file per line: "<contract-name> <path-in-repo>"; repeat the
    // line for several. A bad line warns (like a bad cwd) instead of vanishing.
    case 'publishes': case 'publish': {
      try {
        return { publishes: [publishLib.parseLine(v)] };
      } catch (e) {
        return bad(e.message);
      }
    }
    // One contract per line: "<name>" (any version) or "<name>@<version>"
    // (exactly that one); repeat the line for several. Weaker than after: the
    // card starts once the contract exists, without waiting for code to merge.
    case 'uses': {
      try {
        return { uses: [require('./deps').parseUse(v)] };
      } catch (e) {
        return bad(e.message);
      }
    }
    // Frontmatter flag: chain the whole file — each card waits for the one above.
    case 'sequential': case 'inorder': case 'chain':
      return { sequential: truthy(v) };
    // Frontmatter flag: launch (or park behind deps) every card in the file on import.
    case 'queue': case 'autoqueue':
      return { queue: truthy(v) };
    default:
      return null;
  }
}

// Object.assign would overwrite a repeated `after:`, `publishes:` or `uses:`
// line; concat those instead.
function mergeField(target, parsed) {
  if (!parsed) return;
  const { depTitles, publishes, uses, ...rest } = parsed;
  Object.assign(target, rest);
  if (depTitles) target.depTitles = [...(target.depTitles || []), ...depTitles];
  if (publishes) target.publishes = [...(target.publishes || []), ...publishes];
  if (uses) target.uses = [...(target.uses || []), ...uses];
}

const FIELD_LINE = /^([A-Za-z][A-Za-z _-]{1,20}):\s*(.*)$/;

// One parseField warning → a warnings entry for `card` (null = the whole file).
const warner = (warnings, card) => (value, reason, key) =>
  warnings.push({ card, value, ...(reason && { reason, key }) });

// Frontmatter (--- ... ---) → file-wide defaults + remaining text. `warnings`
// collects { card: null, value, reason?, key? } for a line that failed
// validation (null card = applies to every card in the file, not one heading).
function splitFrontmatter(text, warnings) {
  const m = text.match(/^\s*---\n([\s\S]*?)\n---\n?/);
  if (!m) return { defaults: {}, body: text };
  const defaults = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(FIELD_LINE);
    if (kv) mergeField(defaults, parseField(kv[1], kv[2], warner(warnings, null)));
  }
  return { defaults, body: text.slice(m[0].length) };
}

// Splits `body` on lines matching /^##\s+(?!#)/, ignoring matches inside
// fenced (```) code blocks — same shape as body.split(/^##\s+(?!#)/m).
function splitSections(body) {
  const lines = body.split('\n');
  const parts = [];
  let current = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && /^##\s+(?!#)/.test(line)) {
      parts.push(current.join('\n'));
      current = [line.replace(/^##\s+/, '')];
    } else {
      current.push(line);
    }
  }
  parts.push(current.join('\n'));
  return parts;
}

// Finds the first fence-unaware "### Acceptance..." heading line and splits
// `rest` there. Returns null if there's no such heading outside a fence.
function splitAcceptance(rest) {
  const lines = rest.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
    if (!inFence && /^###\s+acceptance/i.test(line)) {
      return { before: lines.slice(0, i).join('\n').trim(), after: lines.slice(i + 1).join('\n').trim() };
    }
  }
  return null;
}

function parseSection(heading, lines, warnings) {
  const fields = {};
  // Leading "key: value" override lines (blank lines between them are fine).
  // An unknown key ends them: it's prompt text like "Note: ...". A known key
  // with a bad value (BAD) is skipped so a following `after:` still counts;
  // `end` only moves past it once a good line follows, so bad lines at the
  // very end of the block stay in the prompt (e.g. "Repo: <prose>").
  let end = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const kv = line.match(FIELD_LINE);
    const parsed = kv && parseField(kv[1], kv[2], warner(warnings, heading.trim()));
    if (!parsed) break;
    if (parsed === BAD) continue;
    mergeField(fields, parsed);
    end = i + 1;
  }
  let rest = lines.slice(end).join('\n').trim();
  // "### Acceptance" (or "### Acceptance criteria") subsection
  const acc = splitAcceptance(rest);
  if (acc) {
    rest = acc.before;
    if (acc.after) fields.acceptanceCriteria = acc.after;
  }
  return { title: heading.trim(), prompt: rest || heading.trim(), ...fields };
}

// Pure: markdown text → array of card specs. `defaultGroup` (e.g. derived from
// an inbox filename) fills in group for any card that didn't set one itself.
function parseMarkdown(text, defaultGroup) {
  // Collected here (not inside parseField/parseSection) so parseMarkdown stays
  // pure — no logging side effect just from parsing/previewing text. The
  // caller that actually creates cards (createCards) decides what to do with
  // these; attached to the returned array rather than changing its shape, so
  // every existing `const cards = parseMarkdown(...)` call keeps working.
  const warnings = [];
  const { defaults, body } = splitFrontmatter((text || '').replace(/\r\n/g, '\n'), warnings);
  const sequential = !!defaults.sequential;
  delete defaults.sequential;
  delete defaults.depTitles; // deps are per-card; a file-wide default is nonsense
  delete defaults.publishes; // so is a file name every card would claim
  delete defaults.uses; // per-card like deps: a file-wide one would hold the card that publishes it
  if (defaultGroup && !defaults.group) defaults.group = defaultGroup;

  const parts = splitSections(body);
  let cards;
  if (parts.length > 1) {
    // Section mode: parts[0] is preamble (ignored), each other part starts
    // with its heading line.
    cards = parts.slice(1).map((part) => {
      const lines = part.split('\n');
      const section = parseSection(lines[0], lines.slice(1), warnings);
      return { ...defaults, ...section, sequential: undefined };
    }).filter((c) => c.title);
  } else {
    // Checklist mode
    cards = [];
    for (const line of body.split('\n')) {
      const m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.+)$/);
      if (m && m[1] === ' ') cards.push({ ...defaults, title: m[2].trim(), prompt: m[2].trim() });
    }
  }

  // Ordering: `after: previous` chains one card; `sequential: true` in the
  // frontmatter chains every card that didn't declare its own prerequisites.
  cards.forEach((c, i) => {
    const own = (c.depTitles || []).filter((t) => !/^(previous|prev|above)$/i.test(t));
    const wantsPrev = (c.depTitles || []).length !== own.length || (sequential && !own.length);
    c.depTitles = own;
    if (wantsPrev && i > 0) c.afterPrev = true;
  });
  // Only attached when non-empty: parseMarkdown's callers (and its tests)
  // treat the return value as a plain array of cards otherwise.
  if (warnings.length) cards.cwdWarnings = warnings;
  return cards;
}

// One `after:` value → a task id. Tries, in order: an ordinal (#2 = second
// card in this file), an earlier card in this batch by title, a board card by
// title, a board card by id (or 8+-char prefix — how the Sensei names cards).
function resolveDep(value, batch) {
  const v = value.trim();
  const ord = v.match(/^#?(\d{1,2})$/);
  if (ord) return batch[parseInt(ord[1], 10) - 1] || null;
  const ci = v.toLowerCase();
  const inBatch = batch.find((t) => t.title.trim().toLowerCase() === ci);
  if (inBatch) return inBatch;
  const byTitle = state.tasks.find((t) => t.title.trim().toLowerCase() === ci);
  if (byTitle) return byTitle;
  if (/^[0-9a-f][0-9a-f-]{7,35}$/i.test(v)) {
    return state.tasks.find((t) => t.id === v || t.id.startsWith(v)) || null;
  }
  return null;
}

// Create real backlog cards from parsed specs. Returns the created tasks.
function createCards(specs) {
  const depsLib = require('./deps');
  const created = [];
  for (const c of specs) {
    const depIds = [];
    const unresolved = [];
    if (c.afterPrev && created.length) depIds.push(created[created.length - 1].id);
    for (const name of c.depTitles || []) {
      const hit = resolveDep(name, created);
      if (hit) depIds.push(hit.id);
      else unresolved.push(name);
    }
    const task = {
      id: crypto.randomUUID(),
      title: c.title.slice(0, 200),
      prompt: c.prompt || c.title,
      cwd: c.cwd || state.settings.defaultCwd,
      model: c.model || 'default',
      effort: c.effort || 'default',
      permissionMode: c.permissionMode || state.settings.defaultPermissionMode || 'acceptEdits',
      skills: c.skills || [],
      agent: c.agent || null,
      worktree: !!c.worktree,
      openPr: !!c.openPr,
      mcp: !!c.mcp,
      prBaseBranch: c.prBaseBranch || null,
      priority: c.priority || 0,
      acceptanceCriteria: c.acceptanceCriteria || '',
      group: c.group || null,
      issueNumber: Number.isInteger(c.issueNumber) ? c.issueNumber : null,
      publishes: c.publishes || [],
      uses: depsLib.normalizeUses(c.uses || []), // entries already parsed; this dedupes
      status: 'backlog',
      createdAt: new Date().toISOString(),
      createdBy: 'import',
      retries: 0,
      sessionId: null, error: null, resultText: null, stats: null,
    };
    task.deps = depsLib.sanitize(depIds, task.id);
    // Surfaced in the Sensei's snapshot so a typo'd `after:` gets fixed, not lost.
    if (unresolved.length) task.depsUnresolved = unresolved;
    state.tasks.unshift(task);
    created.push(task);
    broadcast({ type: 'task', task });
  }
  // A cwd override that failed validation (see parseField) never silently
  // vanishes — it lands here as an import-tracker entry naming the card, so
  // "why did this run against the board default instead of my repo" has an
  // answer instead of quiet guessing.
  for (const w of specs.cwdWarnings || []) {
    const hit = w.card && created.find((t) => t.title === w.card);
    const affects = w.card ? `card "${w.card}"` : `every card in this import (${created.map((t) => t.title).join(', ') || 'none created'})`;
    require('./errlog').capture('import', {
      taskId: hit ? hit.id : null,
      taskTitle: hit ? hit.title : null,
      text: w.reason
        ? `import: ${w.key || 'publishes'} "${w.value}" on ${affects} was ignored: ${w.reason}`
        : `import: cwd "${w.value}" on ${affects} is not a usable path (expected ./, ~/, an absolute path, a Windows path like C:\\path, or a UNC share like \\\\server\\share) — using the board default cwd instead`,
    });
  }
  const fallback = defaultModeBlocks(specs, created);
  if (fallback.length) {
    require('./errlog').capture('import', {
      taskId: fallback.length === 1 ? fallback[0].id : null,
      taskTitle: fallback.length === 1 ? fallback[0].title : null,
      text: `import: ${fallback.map((t) => `"${t.title}"`).join(', ')} will run in acceptEdits, the board default. ` +
        'It edits files but stops at the first shell command (tests, installs), and a headless card cannot ask, ' +
        'so the run ends in Review. Add `permissions: auto` to the card, or set Default permissions in Settings.',
    });
  }
  if (created.length) save();
  // Second pass, oldest-first: deps resolve against earlier cards in the
  // batch, so only start queuing once every card (and its deps) exists.
  // startTask parks a card with unmet deps in Queued — same as a human
  // pressing run on each; it never re-triggers triage.
  specs.forEach((c, i) => {
    if (c.queue) require('./runner').startTask(created[i].id);
  });
  return created;
}

// Worktree cards that name no mode and so inherit acceptEdits from the board.
// Those are coding cards, they nearly always need a shell command, and the
// block only shows after a whole run is spent. The board default is not proof
// of a choice: saving Settings once stores whatever its select showed, and
// that is acceptEdits. A card that writes `permissions:` itself is left alone.
function defaultModeBlocks(specs, created) {
  return created.filter((t, i) => t.worktree && !specs[i].permissionMode && t.permissionMode === 'acceptEdits');
}

function importMarkdown(text, defaultGroup) {
  return createCards(parseMarkdown(text, defaultGroup));
}

// "app-quality-audit-20260719-2057.md" -> "App quality audit" — strips the
// extension and a trailing -YYYYMMDD-HHMM stamp, dashes become spaces.
function labelFromFilename(name) {
  const base = name.replace(/\.md$/i, '').replace(/-\d{8}-\d{4}$/, '').replace(/-/g, ' ');
  return base.charAt(0).toUpperCase() + base.slice(1);
}

// Imported files pile up forever otherwise — prune anything past the archive window.
function sweepImported(maxAgeDays = 30) {
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  for (const f of fs.readdirSync(IMPORTED)) {
    const file = path.join(IMPORTED, f);
    if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file);
  }
}

// --- data/inbox watcher ---------------------------------------------------
// Drop a .md file in data/inbox/ → cards appear, file moves to inbox/imported.
let onImported = () => {};
const pending = new Map(); // filename -> debounce timer

// Archives `file` into IMPORTED under `destName`. rename first (fast, same
// device); falls back to copy+unlink (cross-device); errlog.captures if both fail
// so a stuck file doesn't just silently re-import on every boot.
function archive(file, destName) {
  const dest = path.join(IMPORTED, destName);
  try {
    fs.renameSync(file, dest);
    return;
  } catch {}
  try {
    fs.copyFileSync(file, dest);
    fs.unlinkSync(file);
  } catch (e) {
    // The source is gone: a racing scan already archived it. Nothing is
    // stranded and nothing will re-import, so the "could not archive" entry
    // would be a permanently-open error about a file that imported fine.
    if (!fs.existsSync(file)) return;
    require('./errlog').capture('import', {
      text: `inbox: could not archive ${path.basename(file)} — will re-import on next scan: ${e.message}`,
    });
  }
}

function processFile(name) {
  const file = path.join(INBOX, name);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return; // moved/deleted before we got to it
  }
  const created = importMarkdown(text, labelFromFilename(name));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (created.length === 0) {
    // Leave it in the inbox, renamed so it's visibly flagged instead of
    // vanishing like a successful import — the skill teaches "file gone =
    // imported", so a silently archived zero-card file reads as success.
    const rejected = path.join(INBOX, name.replace(/\.md$/i, '') + '.rejected.md');
    try {
      fs.renameSync(file, rejected);
    } catch {}
    require('./errlog').capture('import', {
      text: `inbox: ${name} produced no cards (no headings or checklist items) — renamed to ${path.basename(rejected)}`,
    });
    console.log(`inbox: 0 cards from ${name}, left as ${path.basename(rejected)}`);
    return;
  }
  archive(file, `${stamp}-${name}`);
  console.log(`inbox: imported ${created.length} card(s) from ${name}`);
  onImported(created, `inbox file ${name}`);
}

// Debounce (500ms) settles bursts within one write, but a slow writer (scp,
// network mount) can pause mid-write longer than that — reading here would
// import a truncated file. Stat, wait, stat again; a mismatch means the
// writer is still going, so reschedule instead of importing.
function trySettledImport(name) {
  const file = path.join(INBOX, name);
  let before;
  try {
    before = fs.statSync(file);
  } catch {
    return; // moved/deleted before we got to it
  }
  setTimeout(() => {
    let after;
    try {
      after = fs.statSync(file);
    } catch {
      return;
    }
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
      scheduleImport(name);
      return;
    }
    processFile(name);
  }, 300);
}

function scheduleImport(name) {
  clearTimeout(pending.get(name));
  pending.set(name, setTimeout(() => {
    pending.delete(name);
    trySettledImport(name);
  }, 500));
}

function watchInbox(callback) {
  onImported = callback || onImported;
  // Anything already sitting in the inbox (dropped while the server was down)
  for (const f of fs.readdirSync(INBOX)) {
    if (f.endsWith('.md') && !f.endsWith('.rejected.md')) processFile(f);
  }
  fs.watch(INBOX, (event, name) => {
    if (!name || !name.endsWith('.md') || name.endsWith('.rejected.md')) return;
    // fs.watch fires in bursts while the file is being written — debounce.
    scheduleImport(name);
  });
}

// --- AI drafting: natural language → an import document -------------------
// Runs a one-shot `claude -p` on the subscription (no tools, no session) that
// writes a card doc in the import format; the UI puts it in the textarea for
// review before importing.
const { execFile } = require('child_process');

const FORMAT_SPEC = `---
cwd: /path/to/repo        (frontmatter = file-wide defaults, all optional)
model: sonnet             (fable|opus|sonnet|haiku)
worktree: true
openPr: true
base: staging             (PR base branch — set when PRs must target e.g. staging, not the default branch)
sequential: true          (chain the file: each card waits for the one above to be done)
queue: true               (auto-launch every card on import; chained cards park in Queued)
---

## <Card title — imperative, specific>
model: opus               (per-card overrides: model, effort low|medium|high|xhigh|max,
priority: 2                priority 0-3, worktree, openPr, permissions, skills, cwd)
after: <title of an earlier card in this file>   (dependency — repeat the line for several)
publishes: <contract-name> <path-in-repo>        (worktree cards: publish that file as a contract when the card finishes; repeat for several)
uses: <contract-name>[@<version>]                (wait until that contract exists, any version or exactly @N; weaker than after: — the file exists, not the code merged; repeat for several)
<The prompt: instructions for the executing agent.>

### Acceptance
- <verifiable criteria>`;

// Shared one-shot CLI exec for drafting; keeps the session so drafts can be
// refined with follow-up messages. Returns { promise, kill } — kill lets a
// cancelled request stop the claude process instead of burning subscription
// usage to the end. promise resolves { markdown, sessionId }.
function execDraft(args, cwd, timeoutMs) {
  const env = subEnv();
  let child = null;
  const promise = new Promise((resolve, reject) => {
    child = execFile('claude', args, { env, cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        // A non-zero exit still usually carries the real reason on stdout as
        // JSON (usage limits, auth, model errors). Reporting err.message alone
        // echoed the whole prompt back at the user and hid the cause.
        let why = '';
        try {
          const out = JSON.parse(stdout);
          why = String(out.result || out.error || '').trim();
        } catch {}
        return reject(new Error((why || stderr || err.message || 'draft failed').replace(/\s+/g, ' ').slice(0, 300)));
      }
      try {
        const out = JSON.parse(stdout);
        let md = out.result || '';
        // strip a wrapping code fence if the model added one anyway
        md = md.replace(/^\s*```(?:markdown|md)?\n([\s\S]*?)\n```\s*$/m, '$1').trim();
        if (!md) return reject(new Error('empty draft'));
        resolve({ markdown: md, sessionId: out.session_id || null });
      } catch (e) {
        reject(new Error(`unparsable draft output: ${e.message}`));
      }
    });
  });
  require('./awake').hold(child && child.pid); // drafting is agent work too — no Mac sleep mid-draft
  return { promise, kill: () => { try { child && child.kill('SIGTERM'); } catch {} } };
}

function draft(request, ctx = {}) {
  const explore = !!(ctx.explore && ctx.repoPath);
  const prompt = [
    'You draft import documents for Kungfu Kanban — a kanban board where every card is a prompt executed by a fresh coding agent.',
    'Convert the user request below into 1-10 focused cards using EXACTLY this markdown format:',
    '',
    FORMAT_SPEC,
    '',
    'Rules:',
    '- Prompts must be fully self-contained: the executing agent sees NOTHING except the prompt — include repo paths, file names, constraints.',
    '- Every card gets an "### Acceptance" section with verifiable criteria.',
    '- Route frugally: haiku/low for docs and trivial chores, sonnet/medium for routine coding, opus + high only for genuinely hard work.',
    '- When the work targets one of the available repos, set cwd (and worktree: true + openPr: true for coding tasks that should end in a PR).',
    '- When card B builds on card A (needs its code merged), declare it: give B the line "after: <A\'s exact title>" (or set "sequential: true" in the frontmatter to chain the whole file). The board holds a dependent card until its prerequisite is done. NEVER encode a dependency as prose like "stop if X has not merged" — that burns a run discovering the block.',
    '- Set "queue: true" in the frontmatter whenever the file declares after:/sequential: chains — otherwise the cards land in Backlog and nothing launches them.',
    explore
      ? `\nYou are inside the target repo at ${ctx.repoPath}. Before writing the cards, explore it with your Read/Glob/Grep tools — ground every card in REAL files, paths, and the actual architecture. Do not guess paths.`
      : '',
    '',
    `Available repos:\n${(ctx.repos || []).map((r) => `- ${r.name}: ${r.path}`).join('\n') || '(none)'}`,
    `Default cwd: ${ctx.defaultCwd || '(none)'}`,
    '',
    `User request: ${request}`,
    '',
    'Return ONLY the markdown document — no code fences, no commentary before or after.',
  ].filter((l) => l !== '' || true).join('\n');

  const model = require('./models').effective('sonnet');
  const args = ['--output-format', 'json', '--model', model];
  args.push('--tools', explore ? 'Read,Glob,Grep' : '');
  args.push('-p', '--', prompt); // last: `--` ends option parsing — see runner.buildArgs
  return execDraft(args, explore ? ctx.repoPath : undefined, explore ? 420_000 : 180_000); // { promise, kill }
}

// Sharpen ONE prompt in place. Deliberately not a drafting call: it returns a
// better version of the user's own request — no cards, no board side effects —
// so the composer can offer "improve this" without committing to anything.
function improvePrompt(text, ctx = {}) {
  const prompt = [
    'You rewrite task prompts for a coding agent that will execute them with NO other context.',
    'Rewrite the request below so it is specific, self-contained, and verifiable:',
    '- keep the original intent and scope — do not invent new features or expand the ask',
    '- state the concrete outcome, the files or areas involved when they are implied, and any constraints',
    '- end with a short "Acceptance:" line naming how the agent knows it is done',
    '- if the request is already sharp, return it nearly unchanged',
    '- plain prose and short bullets only: no preamble, no headings, no code fences',
    ctx.repoPath ? `\nThe work targets the repo at ${ctx.repoPath}.` : '',
    '',
    `Request:\n${text}`,
    '',
    'Return ONLY the rewritten prompt.',
  ].filter(Boolean).join('\n');

  const model = require('./models').effective('sonnet');
  // no tools: this is a writing pass over the text, not a repo exploration
  return execDraft(['--output-format', 'json', '--model', model, '--tools', '', '-p', '--', prompt], undefined, 120_000);
}

// Refine an existing draft by resuming its session.
function refine(sessionId, message) {
  const args = [
    '-r', sessionId,
    '--output-format', 'json',
    '--tools', '',
    '-p', '--', `${message}\n\nReturn ONLY the complete revised markdown document — no code fences, no commentary.`,
  ];
  return execDraft(args, undefined, 180_000);
}

module.exports = { parseMarkdown, importMarkdown, watchInbox, draft, refine, improvePrompt, resolveDep, labelFromFilename, INBOX, sweepImported };
