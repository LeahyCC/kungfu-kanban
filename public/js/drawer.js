/* Card detail drawer: meta panel, status-gated actions, transcript entries,
 * follow-up. Also home to bypassAndRerun (shared with the attention popup).
 *
 * Performance behavior:
 * - SSE output events are rAF-batched: entries buffer per frame, then one
 *   nearBottom() read + one append run + one conditional scroll (was: a layout
 *   read AND a scroll write per chunk).
 * - Rendered transcript entries are capped at TRANSCRIPT_CAP; overflow drops
 *   from the TOP (never the tail) behind a sticky ".t-omitted" header row.
 * - renderDrawerMeta is change-gated on exactly the fields it renders, so SSE
 *   ticks no longer destroy open <select> dropdowns, focus, or the 'copied'
 *   feedback state.
 * - On open the drawer fetches the FULL task (GET /api/tasks/:id — SSE is going
 *   slim); a server without that endpoint 404s and we fall back to state. */

import { state, RUNNING_LIKE, COLUMNS, CTX_WINDOW } from './state.js';
import { $, esc, relTime, fmtTok, fmtClock, nearBottom, fillSelect, fillModelSelect, modelName } from './util.js';
import { api, confirmDlg, alertDlg, withBusy, toast } from './api.js';
import { depsUnmet, isPrUnshipped, usesUnmet, useLabel } from './deps.js';
import { staleEntries, staleTitle, mergeBlock, blockReason } from './stale.js';
import { mdToHtml } from './markdown.js';
import { loadTasks, applyOptimistic, rollbackOptimistic, mergeTaskResponse } from './board.js';
import { openModal } from './modals.js';
import { openCardTerminal, closeCardTerminal } from './term.js';

let drawerReturnFocus = null;
let lastDrawerActionsKey = null; // rebuild only when status or the merge block changes — a rebuild between mousedown/mouseup eats the click
let lastMetaKey = null; // renderDrawerMeta change gate (reset on every open)

// ---------- transcript: cap + rAF-batched appends ----------
const TRANSCRIPT_CAP = 500;
let omittedCount = 0; // entries dropped from the top for the current drawer view
let pendingEntries = [];
let flushScheduled = false;

// The #transcript element lives in index.html; its log semantics are set from
// here so screen readers announce appended output (additions only).
const transcriptBox = $('#transcript');
if (transcriptBox) {
  transcriptBox.setAttribute('role', 'log');
  transcriptBox.setAttribute('aria-live', 'polite');
  transcriptBox.setAttribute('aria-relevant', 'additions');
  // Tool rows clip to one line; click one to unclip it. A click that ends a
  // text selection is the user copying a command, not asking to expand.
  transcriptBox.addEventListener('click', (ev) => {
    const sel = window.getSelection && window.getSelection();
    if (sel && String(sel)) return;
    const row = ev.target && ev.target.closest && ev.target.closest('.t-entry.tool');
    if (row) row.classList.toggle('open');
  });
}

// Pure windowing: append the synthesized error entry (unless the identical
// permission-block entry already closes the log), then keep the LAST `cap`
// entries. The blocked-entry reverse scan runs on the FULL list, before
// capping. Exported for tests.
// ▶ Run can legitimately park a card instead of launching it (unmet deps, no
// free slot, a gate up). Silence there reads as a dead button — say why.
function notePark(r) {
  if (r && r.queued && r.reason) toast(`⛓ queued — ${r.reason}`, 'status');
  return r;
}

export function planTranscript(entries, taskError, cap = TRANSCRIPT_CAP) {
  const blocked = [...entries].reverse().find((e) => e.kind === 'blocked');
  const list = entries.slice();
  if (taskError && !(blocked && blocked.text === taskError)) list.push({ kind: 'error', text: taskError });
  const omitted = Math.max(0, list.length - cap);
  return { shown: omitted ? list.slice(omitted) : list, omitted };
}

function isOmittedHeader(node) {
  return !!(node && node.classList && node.classList.contains('t-omitted'));
}

function syncOmittedHeader(box) {
  const first = box.firstChild;
  if (isOmittedHeader(first)) {
    if (!omittedCount) { first.remove(); return; }
    first.textContent = `earlier output omitted — ${omittedCount} entries`;
    return;
  }
  if (!omittedCount) return;
  const head = document.createElement('div');
  head.className = 't-omitted';
  head.textContent = `earlier output omitted — ${omittedCount} entries`;
  box.insertBefore(head, first);
}

// Drop from the top until within the cap; the header row is never a victim.
function enforceCap(box) {
  let count = box.children.length - (isOmittedHeader(box.firstChild) ? 1 : 0);
  while (count > TRANSCRIPT_CAP) {
    const victim = isOmittedHeader(box.firstChild) ? box.firstChild.nextSibling : box.firstChild;
    if (!victim) break;
    victim.remove();
    omittedCount++;
    count--;
  }
  syncOmittedHeader(box);
}

// SSE 'output' and follow-up errors land here: buffer per frame, then a single
// append + a single bottom-pin check (60px threshold — readers in scrollback
// are never yanked).
export function appendTranscriptEntry(entry) {
  // Call sites that broadcast a fresh literal to SSE skip store.js's stamp;
  // a live entry's arrival time IS its timestamp, so fill it in here.
  if (!entry.ts) entry.ts = new Date().toISOString();
  pendingEntries.push(entry);
  if (flushScheduled) return;
  flushScheduled = true;
  requestAnimationFrame(flushTranscript);
}

function flushTranscript() {
  flushScheduled = false;
  if (!pendingEntries.length) return;
  const box = $('#transcript');
  if (!box) { pendingEntries = []; return; }
  const entries = pendingEntries;
  pendingEntries = [];
  const pinned = nearBottom(box);
  for (const e of entries) box.appendChild(entryEl(e));
  enforceCap(box);
  if (pinned) box.scrollTop = box.scrollHeight;
}

// ---------- open / close ----------
export async function closeDrawer(force = false) {
  const t = state.tasks.find((x) => x.id === state.drawerId);
  if (!force && t && !$('#promptSaveBtn').classList.contains('hidden')
    && $('#promptEdit').value !== (t.prompt || '')
    && !(await confirmDlg('Discard the unsaved prompt edit?', { confirmLabel: 'Discard', danger: true }))) return;
  $('#drawer').classList.add('hidden');
  closeCardTerminal(); // the shell keeps running server-side; we stop watching it
  state.drawerId = null;
  if (drawerReturnFocus) { try { drawerReturnFocus.focus(); } catch {} drawerReturnFocus = null; }
}

function paintDrawerHead(t) {
  $('#drawerTitle').textContent = t.title || '';
  const kick = $('#drawerKicker');
  if (!kick) return;
  const repo = String(t.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop();
  const id = String(t.id || '');
  const short = id.length > 10 ? id.slice(0, 8) : id;
  const status = RUNNING_LIKE[t.status] ? 'Running' : (t.status || '');
  kick.innerHTML = '';
  const idEl = document.createElement('span');
  idEl.textContent = [short, repo].filter(Boolean).join(' · ');
  const badge = document.createElement('span');
  badge.className = 'drawer-status';
  badge.textContent = status.toUpperCase();
  kick.append(idEl, badge);
}

export async function openDrawer(id) {
  drawerReturnFocus = document.activeElement;
  state.drawerId = id;
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;

  // paint instantly from state; the full task + transcript stream in below
  $('#drawerTitle').textContent = t.title;
  paintDrawerHead(t);
  lastMetaKey = null;
  renderDrawerMeta(t);
  lastDrawerActionsKey = null; // force rebuild — opening a card is not a status change
  renderDrawerActions(t);

  closeCardTerminal(); // opening a card must not show the last card's shell
  omittedCount = 0;
  pendingEntries = [];
  const box = $('#transcript');
  box.innerHTML = '';
  box.classList.add('hidden');
  renderDrawerReport(t, 0); // never show the last card's report while this one loads

  const pe = $('#promptEdit');
  pe.value = t.prompt || '';
  pe.disabled = !!RUNNING_LIKE[t.status];
  $('#promptSaveBtn').classList.add('hidden');
  syncFollowForm(t);

  $('#drawer').classList.remove('hidden');
  $('#drawerClose').focus();

  // SSE task payloads are going slim (no prompt/resultText/acceptanceCriteria),
  // so the drawer fetches the full task. GET /api/tasks/:id may not exist on
  // this server yet — the {error} response falls back to the state task.
  const [full, entries] = await Promise.all([
    api(`/api/tasks/${id}`, { quiet: true }),
    api(`/api/tasks/${id}/transcript`),
  ]);
  if (state.drawerId !== id) return;

  let task = t;
  if (full && !full.error && full.id) {
    task = full;
    const i = state.tasks.findIndex((x) => x.id === id);
    if (i >= 0) state.tasks[i] = { ...state.tasks[i], ...full }; // top up the slim copy
    $('#drawerTitle').textContent = full.title || t.title;
    paintDrawerHead(full.title ? { ...t, ...full } : t);
    lastMetaKey = null;
    renderDrawerMeta(task);
    lastDrawerActionsKey = null;
    renderDrawerActions(task);
    // adopt the full prompt only while the user hasn't started editing
    if ($('#promptSaveBtn').classList.contains('hidden')) pe.value = full.prompt || '';
    pe.disabled = !!RUNNING_LIKE[task.status];
    syncFollowForm(task);
  }

  const list = Array.isArray(entries) ? entries : [];
  const { shown, omitted } = planTranscript(list, task.error);
  omittedCount = omitted;
  for (const e of shown) box.appendChild(entryEl(e));
  syncOmittedHeader(box);
  box.classList.toggle('hidden', !box.children.length && !RUNNING_LIKE[task.status]);
  renderDrawerReport(task, list.length);
  box.scrollTop = box.scrollHeight;
}

$('#promptEdit').addEventListener('input', () => {
  const t = state.tasks.find((x) => x.id === state.drawerId);
  $('#promptSaveBtn').classList.toggle('hidden', !t || $('#promptEdit').value === (t.prompt || ''));
});
$('#promptSaveBtn').addEventListener('click', () => {
  if (!state.drawerId) return;
  // busy/disabled for the whole PATCH — closes the double-save window
  withBusy($('#promptSaveBtn'), async () => {
    const r = await api(`/api/tasks/${state.drawerId}`, { method: 'PATCH', body: { prompt: $('#promptEdit').value } });
    if (!r.error) $('#promptSaveBtn').classList.add('hidden');
  });
});

$('#followForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = e.target.message;
  const btn = e.target.querySelector('button[type="submit"]');
  const msg = input.value.trim();
  if (!msg || !state.drawerId || (btn && btn.disabled)) return;
  if (btn) btn.disabled = true;
  const r = await api(`/api/tasks/${state.drawerId}/followup`, { method: 'POST', body: { message: msg }, quiet: true });
  if (btn) btn.disabled = false;
  if (r.error) {
    appendTranscriptEntry({ kind: 'error', text: r.error }); // batched + capped like SSE output
  } else {
    input.value = '';
    if (r.afterRun) toast('Follow-up queued, it goes when this run ends');
  }
});

const SEND_TITLE = 'Resume this card\'s session with extra instructions — the agent keeps its full context';
const QUEUE_TITLE = 'The card is running: this waits on the card and goes to the same session when the run ends';

// The follow-up box shows once the card has a session, and while it runs: a
// follow-up sent mid-run is queued on the card (listed above the box) and the
// server delivers it when the run ends.
export function syncFollowForm(t) {
  const live = !!RUNNING_LIKE[t.status];
  $('#followForm').classList.toggle('hidden', !live && !t.sessionId);
  const btn = $('#followForm button[type="submit"]');
  btn.textContent = live ? '⏳ Queue' : '▶ Send';
  btn.title = live ? QUEUE_TITLE : SEND_TITLE;
  const q = Array.isArray(t.queuedFollowUps) ? t.queuedFollowUps : [];
  const box = $('#followQueue');
  box.classList.toggle('hidden', !q.length);
  box.innerHTML = q.length
    ? `<div class="follow-queue-head"><span>Queued for when this run ends (${q.length})</span>` +
      '<button type="button" class="ghost mini" data-clear-queue>clear</button></div>' +
      q.map((x) => `<div class="follow-queue-item">${esc(x.message)}</div>`).join('')
    : '';
}

$('#followQueue').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-clear-queue]') || !state.drawerId) return;
  const r = await api(`/api/tasks/${state.drawerId}/followup`, { method: 'DELETE', quiet: true });
  if (r.error) appendTranscriptEntry({ kind: 'error', text: r.error });
});

// ---------- meta panel (change-gated) ----------
// Fingerprint exactly what renderDrawerMeta renders: own fields, the state of
// every dependency and holder (their titles/statuses feed badges), and the
// config option lists. Anything else streaming in (~2s ticks for running
// cards) leaves the DOM — and open selects / focus / 'copied' feedback — alone.
function metaKey(t) {
  const depPart = (t.deps || []).map((id) => {
    const d = state.tasks.find((x) => x.id === id);
    return d ? `${d.v !== undefined ? 'v' + d.v : d.status}/${d.title}` : 'gone';
  }).join(',');
  const held = state.tasks
    .filter((x) => x.status === 'queued' && (x.deps || []).includes(t.id))
    .map((x) => `${x.id}:${x.title}`).join(',');
  const cfg = state.config;
  return JSON.stringify([
    t.v !== undefined ? t.v : null, t.status, t.model, t.effort, t.permissionMode, t.permissionBlocked,
    t.cwd, t.prChecks, t.deps, t.depsUnresolved, t.createdAt, t.updatedAt, t.ctxTokens,
    t.modelUsed, t.skills, t.stats, t.sessionId, t.runCwd, t.prUrl, t.prBaseBranch, t.published,
    depPart, held, usesUnmet(t), t.contractsUsed, staleEntries(t, state.contracts),
    cfg.models, cfg.efforts, cfg.permissionModes,
  ]);
}

export function renderDrawerMeta(t) {
  const key = metaKey(t);
  if (key === lastMetaKey) return;
  lastMetaKey = key;
  const box = $('#drawerMeta');
  box.innerHTML = '';
  const canEdit = !RUNNING_LIKE[t.status];

  // model + effort are live selects: change them right here, next run/follow-up
  // (and manager retries) use the new values
  const mkSel = (label, opts, value, field) => {
    const wrap = document.createElement('label');
    wrap.className = 'drawer-pick';
    wrap.append(label + ' ');
    const sel = document.createElement('select');
    if (field === 'model') fillModelSelect(sel, opts, value || 'default', state.tasks);
    else fillSelect(sel, opts, value || 'default');
    sel.disabled = !canEdit;
    sel.addEventListener('change', () => {
      if (sel.disabled) return;
      sel.disabled = true; // close the double-PATCH window
      api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { [field]: sel.value } })
        .then(() => { sel.disabled = !canEdit; });
    });
    wrap.appendChild(sel);
    box.appendChild(wrap);
  };
  mkSel('model', state.config.models, t.model, 'model');
  mkSel('effort', state.config.efforts, t.effort, 'effort');
  // Live too: a card blocked on permission is fixed by raising this, then re-running.
  mkSel('perms', state.config.permissionModes, t.permissionMode, 'permissionMode');
  renderDrawerNotice(t);

  // Chips carry the short form; the full value lives in the title tooltip. A
  // drawer full of absolute paths and session UUIDs wrapped to six rows of
  // shouting mono and buried the two chips that matter (CI, blocked deps).
  const bits = [];
  // Windows paths use backslashes; splitting on "/" alone left the whole path.
  const repo = String(t.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop();
  bits.push({ text: `folder: ${repo || t.cwd}`, title: t.cwd });
  if (t.prChecks) {
    const c = t.prChecks;
    bits.push(`CI: ${c.failing ? `✕ ${c.failing} failing — ${(c.failed || []).join(' · ')}` : c.pending ? `… ${c.pending} running` : c.noCi ? 'none on this repo' : c.passing ? `✓ ${c.passing} green` : '… waiting for checks'}${c.base ? ` · base ${c.base}` : ''}${c.wrongBase ? ` (card wants ${t.prBaseBranch})` : ''}`);
    if (c.failing && c.infra) bits.push(`⛔ CI blocked by the GitHub account, not this code: ${c.infraNote || 'jobs never start — fix the Actions billing/spending limit'}`);
    if (c.conflicting) bits.push(`⚔ merge conflicts with ${c.base || 'the base branch'}`);
  }
  const unmetD = depsUnmet(t);
  if (unmetD.length) {
    const parts = unmetD.map((d) => isPrUnshipped(d) ? `${d.title} (done, awaiting merge)` : `${d.title} (not done)`);
    bits.push(`⛓ waits for: ${parts.join(' · ')}`);
  } else if ((t.deps || []).length) bits.push({ text: '⛓ deps met', title: 'All prerequisites are done' });
  const unmetU = usesUnmet(t);
  if (unmetU.length) bits.push(`⛓ waits for ${unmetU.map(useLabel).join(' · ')}`);
  const held = state.tasks.filter((x) => x.status === 'queued' && (x.deps || []).includes(t.id));
  if (held.length && (t.status !== 'done' || isPrUnshipped(t))) bits.push(`🖐 blocks: ${held.map((x) => x.title).join(' · ')}`);
  if ((t.depsUnresolved || []).length) bits.push(`⛓ unresolved: ${t.depsUnresolved.join(' · ')}`);
  // one age chip, not two
  if (t.createdAt) {
    const upd = t.updatedAt && t.updatedAt !== t.createdAt ? ` · updated ${relTime(t.updatedAt)}` : '';
    bits.push(`created ${relTime(t.createdAt)}${upd}`);
  }
  if (t.ctxTokens) {
    bits.push({
      text: `context ${Math.round((t.ctxTokens / CTX_WINDOW) * 100)}% full`,
      title: `How full the agent's context window got: ${fmtTok(t.ctxTokens)} of about ${fmtTok(CTX_WINDOW)}`,
    });
  }
  // Always, not only after a fallback: "opus" does not say which opus.
  if (t.modelUsed) bits.unshift({ text: `ran on: ${modelName(t.modelUsed)}`, title: t.modelUsed });
  if (t.skills && t.skills.length) bits.push(`skills: ${t.skills.join(', ')}`);
  // Every version this card published, not just the newest per name.
  for (const p of t.published || []) bits.push({ text: `published: ${p.name} v${p.version}`, title: `sha256 ${p.sha256}` });
  // The contract versions the last launch was built against. Shipped cards say
  // when they are behind too: here it is history, not a call to act.
  const behind = staleEntries(t, state.contracts);
  for (const c of t.contractsUsed || []) {
    const text = `built against ${c.name} v${c.version}`;
    const e = behind.find((x) => x.name === c.name && x.builtVersion === c.version);
    // A pinned entry is never judged, so it must not claim to be compatible.
    const verdict = e && !e.breaking ? ` (${e.pinned ? 'pinned' : 'compatible'})` : '';
    bits.push(e
      ? { text: `${text}, v${e.latestVersion} is out${verdict}`, title: staleTitle(e) }
      : { text, title: `sha256 ${c.sha256}` });
  }
  if (t.stats) {
    // one run-stats chip: turns · wall clock · tokens (was three)
    const s = t.stats;
    const run = [
      s.turns && `${s.turns} turns`,
      s.durationMs && `${Math.round(s.durationMs / 1000)}s`,
      s.outputTokens && `${fmtTok(s.outputTokens)} out`,
    ].filter(Boolean);
    if (run.length) {
      bits.push({
        text: run.join(' · '),
        title: `${s.inputTokens || 0} in / ${s.outputTokens || 0} out tokens`,
      });
    }
  }
  for (const b of bits) {
    const { text, title } = typeof b === 'string' ? { text: b, title: b } : b;
    const span = document.createElement('span');
    span.className = 'badge';
    span.textContent = text;
    span.title = title; // shortened values keep the full string in the tooltip
    box.appendChild(span);
  }
  if (t.sessionId) {
    // claude -r resolves sessions per directory — the copy cd's there first
    const cmd = `cd ${JSON.stringify(t.runCwd || t.cwd)} && claude -r ${t.sessionId}`;
    const b = document.createElement('span');
    b.className = 'badge copyable';
    b.title = `Click to copy (sessions are per-directory, so this cd's into the run dir first):\n${cmd}`;
    // the UUID is unreadable and 60 chars wide — the copy carries it
    b.textContent = '⧉ resume session';
    const idle = '⧉ resume session';
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(cmd);
        b.textContent = '✓ copied';
      } catch {
        b.textContent = '✕ copy blocked';
      }
      setTimeout(() => { b.textContent = idle; }, 1200);
    });
    box.appendChild(b);
  }
  if (t.prUrl) {
    const a = document.createElement('a');
    a.className = 'pr-link';
    a.href = t.prUrl;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = t.prUrl;
    // "PR #159" beats a wrapped 60-char URL; the tooltip and href keep the rest
    const num = /\/pull\/(\d+)/.exec(t.prUrl);
    a.textContent = num ? `PR #${num[1]} ↗` : `${t.prUrl} ↗`;
    box.appendChild(a);
  }
}

// A card that stopped on a refused command. The reason used to be 85 words of
// shell at the very end of the log, and the one button near the top was
// Bypass. In practice these cards had finished their work and tripped on
// cleanup, so the notice says what happened in a sentence and leads with the
// choice that keeps the permission checks on.
function renderDrawerNotice(t) {
  const box = $('#drawerNotice');
  if (!box) return;
  const cmds = t.permissionBlocked || [];
  const show = cmds.length > 0 && t.status === 'review';
  box.classList.toggle('hidden', !show);
  box.innerHTML = '';
  if (!show) return;
  const head = document.createElement('strong');
  head.className = 'notice-head';
  head.textContent = 'Stopped: a command was refused';
  const why = document.createElement('p');
  why.className = 'notice-why';
  why.textContent = `The agent tried to run ${cmds.length > 1 ? `${cmds.length} commands` : 'a command'} that this card's permission mode (${t.permissionMode || 'acceptEdits'}) does not allow. The work it did before that is kept.`;
  const cmd = document.createElement('code');
  cmd.className = 'notice-cmd';
  cmd.textContent = cmds[0];
  cmd.title = cmds.join('\n');
  const acts = document.createElement('div');
  acts.className = 'notice-actions';
  if (t.sessionId) {
    const go = document.createElement('button');
    go.className = 'primary';
    go.textContent = 'Continue without it';
    go.title = 'Resume the same session and tell the agent to skip the refused command and finish';
    go.addEventListener('click', () => withBusy(go, () => continueWithout(t)));
    acts.appendChild(go);
  } else {
    const hint = document.createElement('span');
    hint.className = 'notice-hint';
    hint.textContent = 'To allow it, raise Perms below and press Run.';
    acts.appendChild(hint);
  }
  const bypass = document.createElement('button');
  bypass.className = 'ghost danger-quiet';
  bypass.textContent = '⚡ Bypass & re-run';
  bypass.title = 'Start the card again with every permission check off';
  bypass.addEventListener('click', () => withBusy(bypass, () => bypassAndRerun(t)));
  acts.appendChild(bypass);
  box.append(head, why, cmd, acts);
}

// The agent's closing report, pinned above the log. Only for a finished card
// whose log is long enough to have buried it.
const REPORT_MIN_ROWS = 6;
function renderDrawerReport(task, rows) {
  const box = $('#drawerReport');
  if (!box) return;
  const show = !!task.resultText && !RUNNING_LIKE[task.status] && rows >= REPORT_MIN_ROWS;
  box.classList.toggle('hidden', !show);
  $('#drawerReportBody').innerHTML = show ? mdToHtml(task.resultText) : '';
}

async function moveDrawerCard(t, to) {
  if (!to || to === t.status) return true;
  if (to === 'done' && !(await confirmDlg(`Mark "${t.title}" as Done? No run happens — the card just ships.`, { confirmLabel: '✓ Ship it' }))) {
    return false;
  }
  const prev = applyOptimistic(t.id, { status: to });
  const r = to === 'queued'
    ? notePark(await api(`/api/tasks/${t.id}/run`, { method: 'POST' }))
    : await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: to } });
  if (!r || r.error) {
    rollbackOptimistic(t.id, prev);
    return false;
  }
  t.status = to;
  lastDrawerActionsKey = null;
  renderDrawerActions(t);
  mergeTaskResponse(r);
  return true;
}

// A card built against a contract that has since broken cannot merge from the
// board. The reason is on screen too: a disabled button shows no tooltip on a
// phone. Rebuilding resumes the session, so a card without one has to re-run.
function drawMergeBlock(t, blocking, merge, mk, box) {
  const reason = blockReason(blocking);
  merge.disabled = true;
  merge.title = reason;
  const against = blocking.length > 1 ? `${blocking.length} contracts` : `${blocking[0].name} v${blocking[0].latestVersion}`;
  if (t.sessionId) {
    mk(`↻ Rebuild against ${against}`, '', 'Send a follow-up so the agent updates this card to the current contract', async () => {
      if (!(await confirmDlg(`Rebuild this card against ${against}? This starts a run.`, { confirmLabel: '↻ Rebuild' }))) return;
      const r = await api(`/api/tasks/${t.id}/rebuild`, { method: 'POST', quiet: true });
      if (r.error) await alertDlg(r.error);
    });
  }
  const why = span('badge err', t.sessionId ? reason : `${reason} Re-run the card to rebuild it.`);
  why.id = 'mergeBlockReason';
  merge.setAttribute('aria-describedby', why.id);
  box.appendChild(why);
}

export function renderDrawerActions(t) {
  const canMerge = !RUNNING_LIKE[t.status] && !!t.prUrl && t.status !== 'done';
  const blocking = canMerge ? mergeBlock(t, state.contracts) : [];
  const failing = (t.prChecks && t.prChecks.failing) || 0;
  const blocked = !!(t.permissionBlocked && t.permissionBlocked.length);
  // One main button, and it is the next sensible step for the card's state.
  // Run used to be the main button everywhere, including on a reviewed card
  // with a green PR, where pressing it throws the finished work away.
  const main = t.status !== 'review' ? 'run'
    : blocked ? 'none' // the notice above carries the main button
      : canMerge && !blocking.length && !failing ? 'merge'
        : !t.prUrl && !t.error ? 'done'
          : 'none';
  const key = JSON.stringify([t.status, blocking, main, failing]);
  if (key === lastDrawerActionsKey) return; // e.g. Stop mid-click would eat the click
  lastDrawerActionsKey = key;
  if (RUNNING_LIKE[t.status]) renderDrawerReport(t, 0); // a new run makes the old report stale
  const box = $('#drawerActions');
  box.innerHTML = '';
  const mk = (label, cls, title, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (cls) b.className = cls;
    if (title) b.title = title;
    b.addEventListener('click', () => withBusy(b, fn));
    box.appendChild(b);
    return b;
  };
  // Every status gets a shell: on a running card to watch what it's doing, on a
  // finished one to check the diff or re-run the tests where the agent worked.
  if (state.config.settings && state.config.settings.terminal !== false) {
    mk('▸_ Terminal', 'ghost', "A shell in this card's own working tree — its git worktree when it has one", () => openCardTerminal(t.id));
  }
  if (RUNNING_LIKE[t.status]) {
    mk('⏹ Stop', 'danger', 'Stop the agent (SIGTERM; the partial transcript is kept)', () => api(`/api/tasks/${t.id}/stop`, { method: 'POST' }));
  } else {
    const ran = t.status === 'review' || t.status === 'done';
    mk(ran ? '↻ Run again' : '▶ Run', main === 'run' ? 'primary' : 'ghost', 'Launch now — re-running clears the previous transcript and result', async () => {
      if (t.resultText && !(await confirmDlg('Re-running clears the previous transcript and result. Continue?', { confirmLabel: '▶ Run' }))) return;
      notePark(await api(`/api/tasks/${t.id}/run`, { method: 'POST' }));
    });
    mk('Edit', 'ghost', 'Edit the card (prompt, model, schedule, …)', () => { closeDrawer(true); openModal(t); });
    if (t.status === 'review') mk('✓ Done', main === 'done' ? 'primary' : '', 'Stamp it shipped — moves the card to Done', async () => {
      if (!(await confirmDlg(`Approve "${t.title}" — stamp it Done?`, { confirmLabel: '✓ Approve' }))) return;
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: 'done' } });
      closeDrawer(true);
    });
    if (canMerge) {
      const merge = mk('⇉ Merge PR', main === 'merge' ? 'primary' : '', 'Merge the pull request on GitHub (merge commit) and stamp the card Done', async () => {
        // Red checks used to get the same question as green ones.
        const red = failing
          ? `\n\n${failing} check${failing > 1 ? 's are' : ' is'} failing: ${((t.prChecks && t.prChecks.failed) || []).join(', ') || 'see the PR'}.`
          : '';
        if (!(await confirmDlg(`Merge this PR?\n${t.prUrl}${red}`, { confirmLabel: failing ? '⇉ Merge anyway' : '⇉ Merge', danger: !!failing }))) return;
        const r = await api(`/api/tasks/${t.id}/pr`, { method: 'POST', body: { action: 'merge' }, quiet: true });
        // The contract list here can be a moment old. Retrying cannot lift that block.
        if (r.code === 'stale-contract') await alertDlg(r.error);
        else if (r.error) await alertDlg(`Merge failed: ${r.error}\n\nThe PR is untouched — resolve it on GitHub or retry.`);
      });
      if (blocking.length) drawMergeBlock(t, blocking, merge, mk, box);
      mk('Close PR', 'ghost', 'Close the pull request on GitHub without merging (the branch and work remain)', async () => {
        if (!(await confirmDlg(`Close this PR without merging?\n${t.prUrl}`, { confirmLabel: 'Close PR', danger: true }))) return;
        const r = await api(`/api/tasks/${t.id}/pr`, { method: 'POST', body: { action: 'close' }, quiet: true });
        if (r.error) await alertDlg(`Close failed: ${r.error}`);
      });
    }
    mk('Delete', 'danger drawer-delete', 'Delete the card and its transcript (does not touch git or PRs)', async () => {
      if (!(await confirmDlg('Delete this card and its transcript?', { confirmLabel: 'Delete', danger: true }))) return;
      await api(`/api/tasks/${t.id}`, { method: 'DELETE' });
      closeDrawer(true);
      await loadTasks();
    });

    // move-to-column: the touch-friendly (and keyboard-friendly) alternative
    // to drag & drop — phones can't drag HTML5 cards at all
    const wrap = document.createElement('label');
    wrap.className = 'drawer-pick';
    wrap.append('column ');
    const sel = document.createElement('select');
    sel.title = 'Move the card to another column (Queued launches it when a slot frees up)';
    for (const c of COLUMNS) {
      if (c.key === 'running') continue;
      const op = document.createElement('option');
      op.value = c.key;
      op.textContent = c.label;
      sel.appendChild(op);
    }
    sel.value = t.status;
    sel.addEventListener('change', async () => {
      const to = sel.value;
      sel.disabled = true;
      const ok = await moveDrawerCard(t, to);
      sel.disabled = false;
      if (!ok) sel.value = t.status;
    });
    wrap.appendChild(sel);
    box.appendChild(wrap);

    const row = document.createElement('div');
    row.className = 'move-row';
    const lab = document.createElement('span');
    lab.className = 'move-label';
    lab.textContent = 'MOVE TO';
    const btns = document.createElement('div');
    btns.className = 'move-btns';
    for (const c of COLUMNS) {
      if (c.key === 'running') continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.label;
      if (c.key === t.status) b.className = 'on';
      b.addEventListener('click', () => withBusy(b, () => moveDrawerCard(t, c.key)));
      btns.appendChild(b);
    }
    row.append(lab, btns);
    box.appendChild(row);
  }
}

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

export function entryEl(e) {
  const div = document.createElement('div');
  div.className = `t-entry ${e.kind}`;
  // The clock floats into the left gutter (ignored on .tool rows, which are
  // already flex) — so it leads every entry without re-shaping any of them.
  const clock = fmtClock(e.ts);
  if (clock) {
    const t = span('t-time', clock);
    t.title = new Date(e.ts).toLocaleString();
    div.appendChild(t);
  }
  if (e.kind === 'assistant' || e.kind === 'result') {
    div.classList.add('md');
    // into a child, not div.innerHTML — that would wipe the clock span
    const body = document.createElement('div');
    body.innerHTML = mdToHtml(e.text);
    div.appendChild(body);
  } else if (e.kind === 'tool') {
    // "Bash gh api …" → a terminal command line: bright tool name, dim
    // argument clipped to one line (CSS), full text on hover / click.
    const i = e.text.indexOf(' ');
    div.title = e.text;
    div.appendChild(span('t-tool-name', i < 0 ? e.text : e.text.slice(0, i)));
    if (i >= 0) div.appendChild(span('t-tool-args', e.text.slice(i + 1)));
  } else {
    div.appendChild(document.createTextNode(e.text));
  }
  return div;
}

// A card stalled because its permission mode wouldn't allow the tool it
// needed. Bypassing is a deliberate, human-initiated risk choice — it is
// NOT clamped by the manager's permissionCeiling like manager-picked modes are.
// Lives here (not the attention popup) so both callers import it downward.
// The safe way past a refused command: same session, same permission mode,
// one instruction. The server clears the block when the follow-up starts.
const SKIP_REFUSED =
  'The command you tried was refused, and it will stay refused. Do not try it again and do not look for '
  + 'another way to do the same thing. Finish the task without it, then report what is done and what is left.';
export async function continueWithout(t) {
  const r = await api(`/api/tasks/${t.id}/followup`, { method: 'POST', body: { message: SKIP_REFUSED } });
  if (r.error) return;
  toast(`"${t.title}" is carrying on without that command.`, 'status');
}

export async function bypassAndRerun(t) {
  if (!(await confirmDlg(
    `Re-run "${t.title}" with bypassPermissions? It skips every permission prompt for this card.`,
    { confirmLabel: '⚡ Bypass & re-run', danger: true },
  ))) return;
  const r = await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { permissionMode: 'bypassPermissions' } });
  if (r.error) return;
  const r2 = await api(`/api/tasks/${t.id}/run`, { method: 'POST' });
  if (r2.error) return;
  if (notePark(r2).queued) return; // parked, not running — don't claim otherwise
  toast(`"${t.title}" is back on the mats, running unrestricted.`, 'status');
}

$('#drawerClose').addEventListener('click', () => closeDrawer());

// Test hook: module-level transcript state survives across tests in one process.
export function __resetDrawerForTests() {
  omittedCount = 0;
  pendingEntries = [];
  flushScheduled = false;
  lastMetaKey = null;
  lastDrawerActionsKey = null;
}
