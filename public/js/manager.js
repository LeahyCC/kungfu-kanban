/* The Sensei (manager) tab, the error tracker, and the attention popup — kept
 * together because they cross-reference (renderManager → renderAttn, errors'
 * "Ask Sensei" → showTab, both → openDrawer). */

import { state } from './state.js';
import { $, nearBottom, fmtLogTs, fillSelect, fillModelSelect, announce } from './util.js';
import { api, confirmDlg, withBusy, toast } from './api.js';
import { openDrawer, bypassAndRerun, continueWithout } from './drawer.js';
import { loadTasks } from './board.js';
import { loadArchive } from './archive.js';
import { loadContracts } from './contracts.js';
import { groupErrors } from './errgroup.js';

// ---------- tabs ----------
const TABS = [
  ['#tabBoard', 'board', '#board'],
  ['#tabManager', 'manager', '#managerView'],
  ['#tabArchive', 'archive', '#archiveView'],
  ['#tabContracts', 'contracts', '#contractsView'],
];
export function showTab(which) {
  $('#boardToolbar').classList.toggle('hidden', which !== 'board');
  const stage = $('#boardStage');
  if (stage) stage.classList.toggle('hidden', which !== 'board');
  for (const [tabSel, key, panelSel] of TABS) {
    $(panelSel).classList.toggle('hidden', which !== key);
    const tab = $(tabSel);
    tab.classList.toggle('active', which === key);
    tab.setAttribute('aria-selected', which === key ? 'true' : 'false');
    tab.tabIndex = which === key ? 0 : -1;
  }
  if (which === 'manager') loadManager();
  if (which === 'archive') loadArchive();
  if (which === 'contracts') loadContracts();
}
$('#tabBoard').addEventListener('click', () => showTab('board'));
$('#tabManager').addEventListener('click', () => showTab('manager'));
$('#tabArchive').addEventListener('click', () => showTab('archive'));
$('#tabContracts').addEventListener('click', () => showTab('contracts'));
// roving arrow-key navigation across the tabs, with wraparound
document.querySelector('.app-tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const tabs = [...document.querySelectorAll('.app-tab')];
  const i = tabs.indexOf(document.activeElement);
  if (i === -1) return;
  e.preventDefault();
  const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
  next.focus();
  next.click();
});

export async function loadManager() {
  state.mgrState = await api('/api/manager');
  renderManager();
}

// Board-tab badge freshness without a full render: SSE events arrive far more
// often than the badge needs to change, so calls collapse into one fetch per
// >=5s (trailing). Updates mgrState, the #suggCount pill, and the attention
// chip only — never the hidden manager DOM.
let badgeTimer = null;
export function refreshMgrBadgeSoon() {
  if (badgeTimer) return;
  badgeTimer = setTimeout(async () => {
    badgeTimer = null;
    if (!$('#managerView').classList.contains('hidden')) return; // visible tab fetches directly
    const r = await api('/api/manager', { quiet: true });
    if (!r || r.error || !Array.isArray(r.suggestions)) return;
    state.mgrState = r;
    const pill = $('#suggCount');
    pill.textContent = r.suggestions.length;
    pill.classList.toggle('hidden', !r.suggestions.length);
    renderAttn();
  }, 5000);
}

// count changes announced through the chips' own text (polite, atomic)
$('#suggCount').setAttribute('aria-live', 'polite');
$('#suggCount').setAttribute('aria-atomic', 'true');
$('#attnChipText').setAttribute('aria-live', 'polite');
$('#attnChipText').setAttribute('aria-atomic', 'true');

// SSE refreshes rewrite the settings form from server state — but never while
// the user has unsaved edits mid-form (that silently threw their input away).
let mgrFormDirty = false;
$('#mgrForm').addEventListener('input', () => { mgrFormDirty = true; syncAutoActions(); });

// The four verdicts the Semi rung holds back — each one releasable on its own.
const AUTO_ACTIONS = ['merge_pr', 'approve_task', 'reject_task', 'followup_task'];

// The per-action switches only mean anything on Semi: Suggest holds everything
// regardless, Auto releases everything regardless. Rather than let them read as
// live settings that do nothing, disable them off-Semi and say which it is.
function syncAutoActions() {
  const f = $('#mgrForm');
  const level = f.autonomy.value;
  const box = $('#autoActions');
  const semi = level === 'semi';
  box.classList.toggle('inert', !semi);
  for (const a of AUTO_ACTIONS) f[`auto_${a}`].disabled = !semi;
  box.querySelector('.auto-note').textContent = semi ? ''
    : level === 'auto' ? 'Auto takes every action below without asking.'
      : 'Suggest queues every action below for your ✓.';
}

export function setMgrBusy(busy) {
  $('#mgrBusy').classList.toggle('hidden', !busy);
  $('#mgrStopBtn').classList.toggle('hidden', !busy);
  const form = $('#mgrChatForm');
  form.message.disabled = !!busy;
  form.querySelector('button[type="submit"]').disabled = !!busy;
  form.message.placeholder = busy
    ? 'the Sensei is thinking — one run at a time…'
    : "e.g. plan the auth refactor into cards, or: what's blocking?";
}

export function renderManager() {
  if (!state.mgrState) return;
  const c = state.mgrState.config;
  const f = $('#mgrForm');
  if (!mgrFormDirty) {
    f.enabled.checked = !!c.enabled;
    fillModelSelect(f.model, state.config.models, c.model, state.tasks);
    fillSelect(f.effort, state.config.efforts, c.effort);
    f.autonomy.value = c.autonomy;
    f.stylePrompt.value = c.stylePrompt || '';
    f.onFinish.checked = !!c.triggers.onFinish;
    f.onNewCard.checked = !!c.triggers.onNewCard;
    f.intervalMin.value = c.triggers.intervalMin || 0;
    f.maxLaunchesPerHour.value = c.maxLaunchesPerHour;
    f.maxRetries.value = c.maxRetries;
    for (const a of AUTO_ACTIONS) f[`auto_${a}`].checked = !!(c.autoActions || {})[a];
    fillSelect(f.permissionCeiling, state.config.permissionModes, c.permissionCeiling);
  }
  syncAutoActions();

  setMgrBusy(state.mgrState.busy);

  // chat
  const chat = $('#mgrChat');
  const pinned = !chat.children.length || nearBottom(chat);
  chat.innerHTML = '';
  for (const m of state.mgrState.chat) {
    const div = document.createElement('div');
    div.className = `chat-msg ${m.role}`;
    div.textContent = m.text;
    chat.appendChild(div);
  }
  if (pinned) chat.scrollTop = chat.scrollHeight;

  // suggestions
  const sug = $('#mgrSuggestions');
  sug.innerHTML = '';
  if (!state.mgrState.suggestions.length) sug.innerHTML = '<div class="empty-col">nothing pending</div>';
  for (const s of state.mgrState.suggestions) sug.appendChild(suggestionCard(s));
  const pill = $('#suggCount');
  pill.textContent = state.mgrState.suggestions.length;
  pill.classList.toggle('hidden', !state.mgrState.suggestions.length);

  // log
  const logBox = $('#mgrLog');
  logBox.innerHTML = '';
  for (const e of state.mgrState.log) {
    const div = document.createElement('div');
    div.className = `log-entry ${e.kind}`;
    div.textContent = `${fmtLogTs(e.ts)} · ${e.kind} · ${e.text}`;
    logBox.appendChild(div);
  }

  syncRail(c);
  renderAttn();
}

const AUTONOMY_NOTE = {
  suggest: 'Holding every action for your check.',
  semi: 'Routes and runs on its own. Approvals and retries wait for you.',
  auto: 'Acting within the guardrails you set.',
};

// Same breakpoint as the phone layout in console.css.
function phoneWidth() {
  return typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches;
}

export function railOn() {
  return document.documentElement.classList.contains('kk-rail-on');
}

export function setRail(on) {
  document.documentElement.classList.toggle('kk-rail-on', !!on);
  const label = $('#railLabel');
  if (label) label.textContent = on ? 'Hide Sensei' : 'Show Sensei';
  try { localStorage.setItem('kk-rail', on ? '1' : '0'); } catch {}
  if (on) syncRail(state.mgrState && state.mgrState.config);
}

function syncRail(c) {
  if (!railOn()) return;
  const sugg = (state.mgrState && state.mgrState.suggestions) || [];
  const blocked = attnBlocked();
  const count = sugg.length + blocked.length;
  const rc = $('#railCount');
  if (rc) rc.textContent = String(count);
  if (c) {
    const watch = $('#railWatch');
    // "watching" while the Sensei was switched off read as if it were about to act.
    if (watch) watch.textContent = c.enabled ? `watching · ${c.model || 'default'}/${c.effort || 'default'}` : 'off';
    const note = $('#railNote');
    if (note) note.textContent = c.enabled ? (AUTONOMY_NOTE[c.autonomy] || '') : 'The Sensei is off. Cards that need you still show here.';
    for (const b of document.querySelectorAll('#railAutonomy button')) {
      b.classList.toggle('active', b.dataset.level === c.autonomy);
    }
  }
  fillAttn($('#railList'), sugg, blocked, count);
  const logBox = $('#railLog');
  if (logBox && state.mgrState) {
    logBox.innerHTML = '';
    for (const e of (state.mgrState.log || []).slice(0, 8)) {
      const row = document.createElement('div');
      row.className = 'rail-act';
      const t = document.createElement('span');
      t.textContent = fmtLogTs(e.ts);
      const x = document.createElement('span');
      const verb = document.createElement('b');
      verb.textContent = e.kind || '';
      x.append(verb, document.createTextNode(e.text ? ` ${e.text}` : ''));
      row.append(t, x);
      logBox.appendChild(row);
    }
  }
}

// shared by the "Pending suggestions" panel and the attention popup
function suggestionCard(s) {
  const div = document.createElement('div');
  div.className = 'suggestion';
  const head = document.createElement('div');
  head.className = 'sugg-head';
  head.textContent = describeAction(s.action) + (s.guard ? ` ⚠️ ${s.guard}` : '');
  const why = document.createElement('div');
  why.className = 'sugg-why';
  why.textContent = s.action.reasoning || '';
  const actions = document.createElement('div');
  actions.className = 'sugg-actions';
  const ok = document.createElement('button');
  ok.className = 'primary';
  ok.textContent = '✓ Approve';
  const no = document.createElement('button');
  no.className = 'danger';
  no.textContent = '✗ Reject';
  const decide = async (approve) => {
    ok.disabled = no.disabled = true;
    await api(`/api/manager/suggestions/${s.id}`, { method: 'POST', body: { approve } });
    await Promise.all([loadManager(), approve ? loadTasks() : Promise.resolve()]);
  };
  ok.addEventListener('click', () => decide(true));
  no.addEventListener('click', () => decide(false));
  actions.append(ok, no);
  div.append(head, why, actions);
  return div;
}

function describeAction(a) {
  switch (a.type) {
    case 'create_task': return `Create "${a.title}" [${a.model || 'default'}/${a.effort || 'default'}]${a.autoRun ? ' and run' : ''}`;
    case 'update_task': return `Update task ${taskTitle(a.taskId)}`;
    case 'run_task': return `Run ${taskTitle(a.taskId)}`;
    case 'approve_task': return `Approve ${taskTitle(a.taskId)} → Done`;
    case 'reject_task': return `Retry ${taskTitle(a.taskId)} with feedback: ${(a.feedback || '').slice(0, 100)}`;
    case 'followup_task': return `Follow up ${taskTitle(a.taskId)}: ${(a.message || '').slice(0, 100)}`;
    case 'requeue_task': return `Requeue ${taskTitle(a.taskId)} (no retry burned)`;
    case 'retarget_pr': return `Retarget the PR of ${taskTitle(a.taskId)} → base ${a.prBaseBranch || '?'}`;
    case 'resolve_error': return `Mark error ${(a.errorId || '?')} resolved in the tracker`;
    default: return a.type;
  }
}
function taskTitle(id) {
  const t = state.tasks.find((x) => x.id === id);
  return t ? `"${t.title}"` : (id || '?').slice(0, 8);
}

$('#mgrForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  await api('/api/manager/config', {
    method: 'PUT',
    body: {
      enabled: f.enabled.checked,
      model: f.model.value,
      effort: f.effort.value,
      autonomy: f.autonomy.value,
      stylePrompt: f.stylePrompt.value,
      triggers: {
        onFinish: f.onFinish.checked,
        onNewCard: f.onNewCard.checked,
        intervalMin: parseInt(f.intervalMin.value, 10) || 0,
      },
      maxLaunchesPerHour: parseInt(f.maxLaunchesPerHour.value, 10) || 10,
      maxRetries: parseInt(f.maxRetries.value, 10) || 0,
      autoActions: Object.fromEntries(AUTO_ACTIONS.map((a) => [a, f[`auto_${a}`].checked])),
      permissionCeiling: f.permissionCeiling.value,
    },
  });
  mgrFormDirty = false;
  await loadManager();
});

$('#clearChatBtn').addEventListener('click', async (e) => {
  if (!(await confirmDlg('Clear the Sensei chat history?', { confirmLabel: 'Clear', danger: true }))) return;
  await withBusy(e.target, async () => {
    await api('/api/manager/clear', { method: 'POST', body: { chat: true } });
    await loadManager();
  });
});
$('#clearLogBtn').addEventListener('click', async (e) => {
  if (!(await confirmDlg('Clear the activity log?', { confirmLabel: 'Clear', danger: true }))) return;
  await withBusy(e.target, async () => {
    await api('/api/manager/clear', { method: 'POST', body: { log: true } });
    await loadManager();
  });
});

$('#mgrChatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = e.target.message;
  const msg = input.value.trim();
  if (!msg || input.disabled || (state.mgrState && state.mgrState.busy)) return;
  input.value = '';
  setMgrBusy(true); // one Sensei run at a time — each is a paid subscription call
  (async () => {
    await api('/api/manager/chat', { method: 'POST', body: { message: msg } });
    await loadManager(); // renderManager restores the real busy state
  })();
});

// ---------- error tracker ----------
let errList = [];
let errReturnFocus = null;

export function renderErrChip(open) {
  const chip = $('#errChip');
  $('#errChipText').textContent = open;
  chip.classList.toggle('hidden', !open);
}

export async function loadErrors() {
  const r = await api('/api/errors', { quiet: true });
  if (!Array.isArray(r.errors)) return;
  errList = r.errors;
  renderErrChip(r.open || 0);
  if (!$('#errorsBackdrop').classList.contains('hidden')) renderErrList();
}

function renderErrList() {
  const box = $('#errList');
  box.innerHTML = '';
  if (!errList.length) {
    box.innerHTML = '<div class="empty-col">no errors logged — the dojo is at peace 🧘</div>';
    return;
  }
  // Open entries first, with the same failure on several cards folded into one
  // row: six "Filename too long" rows used to need six clicks. What is already
  // resolved sits behind a History fold, out of the way.
  const open = errList.filter((e) => !e.resolved);
  const done = errList.filter((e) => e.resolved);
  if (!open.length) {
    const calm = document.createElement('div');
    calm.className = 'empty-col';
    calm.textContent = 'Nothing open.';
    box.appendChild(calm);
  }
  for (const g of groupErrors(open)) box.appendChild(errRow(g[0], g));
  if (done.length) {
    const hist = document.createElement('details');
    hist.className = 'err-history';
    const sum = document.createElement('summary');
    sum.textContent = `History (${done.length} resolved)`;
    hist.appendChild(sum);
    for (const e of done) hist.appendChild(errRow(e, [e]));
    box.appendChild(hist);
  }
}

// One row for `e`, standing in for every entry in `group`.
function errRow(e, group) {
  const row = document.createElement('div');
  row.className = `err-row${e.resolved ? ' resolved' : ''}`;
  const head = document.createElement('div');
  head.className = 'err-head';
  const kind = document.createElement('span');
  kind.className = 'badge err-kind';
  kind.textContent = e.kind;
  const when = document.createElement('span');
  when.className = 'err-when';
  when.textContent = fmtLogTs(e.lastAt || e.ts) + (e.count > 1 ? ` · ×${e.count}` : '');
  head.append(kind, when);
  if (group.length > 1) {
    const many = document.createElement('span');
    many.className = 'err-card';
    many.textContent = `${group.length} cards`;
    many.title = group.map((x) => x.taskTitle).filter(Boolean).join('\n');
    head.append(many);
  } else if (e.taskTitle) {
    const card = document.createElement(e.taskId && state.tasks.some((t) => t.id === e.taskId) ? 'a' : 'span');
    card.className = 'err-card';
    card.textContent = e.taskTitle;
    if (card.tagName === 'A') {
      card.href = '#';
      card.title = 'Open this card';
      card.addEventListener('click', (ev) => { ev.preventDefault(); closeErrors(); openDrawer(e.taskId); });
    }
    head.append(card);
  }
  if (e.resolved) {
    const by = document.createElement('span');
    by.className = 'err-resolved-by';
    by.textContent = `✓ resolved${e.resolvedBy ? ` · ${e.resolvedBy}` : ''}`;
    head.append(by);
  } else {
    const ok = document.createElement('button');
    ok.className = 'ghost mini err-resolve';
    ok.textContent = group.length > 1 ? `✓ resolve ${group.length}` : '✓ resolve';
    ok.title = 'Mark handled — it stays in the history below for two weeks';
    ok.addEventListener('click', () => withBusy(ok, async () => {
      for (const x of group) await api(`/api/errors/${x.id}/resolve`, { method: 'POST' });
      await loadErrors();
    }));
    head.append(ok);
  }
  const text = document.createElement('div');
  text.className = 'err-text';
  text.textContent = e.text;
  row.append(head, text);
  // The detail often repeats the command the text already ends with.
  const repeats = e.detail && String(e.text || '').includes(String(e.detail).slice(0, 60));
  if (e.detail && e.detail !== e.text && !repeats && group.length === 1) {
    const detail = document.createElement('div');
    detail.className = 'err-detail';
    if (/^https:\/\/\S+$/.test(e.detail)) {
      const a = document.createElement('a');
      a.href = e.detail;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = e.detail;
      detail.appendChild(a);
    } else {
      detail.textContent = e.detail;
    }
    row.append(detail);
  }
  return row;
}

function openErrors() {
  errReturnFocus = document.activeElement;
  // Asking the Sensei costs a run. It is the main button only when the Sensei
  // is switched on; otherwise clearing the list is.
  const on = !!(state.mgrState && state.mgrState.config && state.mgrState.config.enabled);
  $('#errAskSenseiBtn').className = on ? 'primary' : 'ghost';
  $('#errResolveAllBtn').className = on ? 'ghost' : 'primary';
  renderErrList(); // last known state immediately…
  $('#errorsBackdrop').classList.remove('hidden');
  loadErrors(); // …then the fresh list
}
export function closeErrors() {
  $('#errorsBackdrop').classList.add('hidden');
  if (errReturnFocus) { try { errReturnFocus.focus(); } catch {} errReturnFocus = null; }
}

$('#errChip').addEventListener('click', openErrors);
$('#errCloseBtn').addEventListener('click', closeErrors);
$('#errorsBackdrop').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeErrors();
});
$('#errResolveAllBtn').addEventListener('click', async (e) => {
  if (!(await confirmDlg('Mark every open error resolved without fixing anything?', { confirmLabel: '✓ Resolve all' }))) return;
  await withBusy(e.target, async () => {
    await api('/api/errors/resolve-all', { method: 'POST' });
    await loadErrors();
  });
});
$('#errAskSenseiBtn').addEventListener('click', (e) => withBusy(e.target, async () => {
  const msg = 'Fix the open errors in the error tracker (listed in your prompt under "Open operational errors"). '
    + 'Operations only: raise permissions and re-run permission-blocked cards, retarget wrong-base PRs (retarget_pr), '
    + 'recover stalled PR flows and launch failures — never fix code from here; ci-failing test/lint entries get '
    + 'reject_task with feedback instead. Mark every entry you handle resolved (resolve_error).';
  const r = await api('/api/manager/chat', { method: 'POST', body: { message: msg } });
  if (r.error) return;
  closeErrors();
  showTab('manager');
}));

// ---------- attention popup (Sensei suggestions + permission-blocked cards) ----------
// non-nagging: only auto-opens on the 0→N transition, mirroring errChip
let attnDismissed = false;
let attnPrevCount = 0;
let attnReturnFocus = null;

function attnBlocked() {
  return state.tasks.filter((t) => t.permissionBlocked && t.status === 'review');
}

function blockedCard(t) {
  const div = document.createElement('div');
  div.className = 'suggestion';
  const head = document.createElement('div');
  head.className = 'sugg-head';
  head.textContent = `A command was refused: "${t.title}"`;
  const why = document.createElement('div');
  why.className = 'sugg-why sugg-cmd';
  // The raw command is a paragraph of shell. CSS clips it to two lines; the
  // tooltip and the card itself carry the rest.
  why.textContent = (t.permissionBlocked || []).join(', ');
  why.title = why.textContent;
  const actions = document.createElement('div');
  actions.className = 'sugg-actions';
  const open = document.createElement('button');
  open.className = 'ghost';
  open.textContent = 'Open card';
  open.addEventListener('click', () => { closeAttn(); if (phoneWidth()) setRail(false); openDrawer(t.id); });
  actions.append(open);
  // Bypass used to be the only fix on offer. Most blocked cards had finished
  // their work and tripped on cleanup, so the safe choice comes first.
  if (t.sessionId) {
    const go = document.createElement('button');
    go.className = 'primary';
    go.textContent = 'Continue without it';
    go.title = 'Resume the same session and tell the agent to skip the refused command and finish';
    go.addEventListener('click', (e) => withBusy(e.target, () => continueWithout(t)));
    actions.append(go);
  }
  const bypass = document.createElement('button');
  bypass.className = 'ghost danger-quiet';
  bypass.textContent = '⚡ Bypass & re-run';
  bypass.title = 'Start the card again with every permission check off';
  bypass.addEventListener('click', (e) => withBusy(e.target, () => bypassAndRerun(t)));
  actions.append(bypass);
  div.append(head, why, actions);
  return div;
}

// shown once when any held suggestion is capped, so the human can either
// approve-all (runs regardless of the cap) or raise the ceiling for next time
function capNotice() {
  const div = document.createElement('div');
  div.className = 'suggestion';
  const why = document.createElement('div');
  why.className = 'sugg-why';
  const cur = (state.mgrState && state.mgrState.config && state.mgrState.config.maxLaunchesPerHour) || 0;
  why.textContent = `Some suggestions are held by the hourly launch cap (${cur}/hr). Approve-all still runs them now — Raise cap lifts the ceiling for future auto-launches.`;
  const actions = document.createElement('div');
  actions.className = 'sugg-actions';
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.value = cur + 10;
  input.style.width = '5em';
  const raise = document.createElement('button');
  raise.className = 'ghost';
  raise.textContent = 'Raise cap';
  raise.addEventListener('click', (e) => withBusy(e.target, async () => {
    const n = parseInt(input.value, 10);
    if (!Number.isInteger(n) || n < 0) return;
    await api('/api/manager/config', { method: 'PUT', body: { maxLaunchesPerHour: n } });
    await loadManager();
  }));
  actions.append(input, raise);
  div.append(why, actions);
  return div;
}

export function renderAttn() {
  const sugg = (state.mgrState && state.mgrState.suggestions) || [];
  const blocked = attnBlocked();
  const count = sugg.length + blocked.length;

  $('#attnChipText').textContent = count;
  $('#attnChip').classList.toggle('hidden', !count);

  // Rebuild the lists only while something is showing them. Task events
  // arrive every ~2s per running card.
  if (!$('#attnBackdrop').classList.contains('hidden')) fillAttn($('#attnList'), sugg, blocked, count);
  if (railOn()) fillAttn($('#railList'), sugg, blocked, count);
  const rc = $('#railCount');
  if (rc) rc.textContent = String(count);

  if (count > 0 && attnPrevCount === 0 && !attnDismissed) {
    // never steal focus out of a text field (e.g. mid-typing in the filter)
    const ae = document.activeElement;
    const typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable);
    // On a phone the rail is the whole screen: opening it by itself hid the
    // board behind a panel on every load with a blocked card. The chip is enough.
    if (typing || phoneWidth()) announce(`${count} item${count > 1 ? 's' : ''} need your attention`);
    else setRail(true);
  }
  if (count === 0) attnDismissed = false;
  attnPrevCount = count;
}

function fillAttn(box, sugg, blocked, count) {
  if (!box) return;
  box.innerHTML = '';
  if (!count) box.innerHTML = '<div class="empty-col">Nothing waits on you.</div>';
  else {
    if (sugg.some((s) => s.guard === 'hourly launch cap reached')) box.appendChild(capNotice());
    for (const s of sugg) box.appendChild(suggestionCard(s));
    for (const t of blocked) box.appendChild(blockedCard(t));
  }
}

function openAttn() {
  attnReturnFocus = document.activeElement;
  const sugg = (state.mgrState && state.mgrState.suggestions) || [];
  const blocked = attnBlocked();
  fillAttn($('#attnList'), sugg, blocked, sugg.length + blocked.length);
  $('#attnBackdrop').classList.remove('hidden');
  // move focus into the popup (auto-open used to appear silently behind it)
  const first = $('#attnList').querySelector('button') || $('#attnCloseBtn');
  if (first && first.focus) first.focus();
}
export function closeAttn() {
  $('#attnBackdrop').classList.add('hidden');
  attnDismissed = true;
  if (attnReturnFocus) { try { attnReturnFocus.focus(); } catch {} attnReturnFocus = null; }
}

$('#mgrStopBtn').addEventListener('click', (e) => withBusy(e.target, async () => {
  const r = await api('/api/manager/stop', { method: 'POST' });
  if (!r.error) toast('Sensei run stopped — nothing was applied.', 'status');
}));

function toggleRail() {
  if (railOn()) { setRail(false); attnDismissed = true; }
  else { attnDismissed = false; setRail(true); }
}
// The chip says something needs you, so it always shows the list. It used to
// toggle, and on a wide screen (rail open by default) the first click hid it.
$('#attnChip').addEventListener('click', () => {
  showTab('board');
  attnDismissed = false;
  setRail(true);
  const first = $('#railList').querySelector('button');
  if (first) first.focus();
});
$('#railToggle').addEventListener('click', toggleRail);
$('#railHide').addEventListener('click', () => { setRail(false); attnDismissed = true; });
$('#railAll').addEventListener('click', openAttn);
for (const b of document.querySelectorAll('#railAutonomy button')) {
  b.addEventListener('click', () => {
    const f = $('#mgrForm');
    if (!state.mgrState || !f || !f.autonomy) return;
    f.autonomy.value = b.dataset.level;
    f.requestSubmit();
  });
}
if (railOn()) {
  const label = $('#railLabel');
  if (label) label.textContent = 'Hide Sensei';
}
$('#railAsk').addEventListener('submit', (e) => {
  e.preventDefault();
  const msg = $('#railAskInput').value.trim();
  if (!msg) return;
  $('#railAskInput').value = '';
  showTab('manager');
  const chat = document.querySelector('#mgrChatForm [name=message]');
  if (!chat) return;
  chat.value = msg;
  $('#mgrChatForm').requestSubmit();
});
$('#attnCloseBtn').addEventListener('click', closeAttn);
$('#attnBackdrop').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeAttn();
});
// Approve/Reject all cover EVERYTHING in the popup, not just Sensei
// suggestions — a popup of only permission-blocked cards used to make both
// buttons silent no-ops. Approve = bypass & re-run the blocked cards (one
// confirm for the batch, since bypass is a deliberate risk choice); Reject =
// acknowledge and dismiss them.
$('#attnApproveAllBtn').addEventListener('click', (e) => withBusy(e.target, async () => {
  const sugg = (state.mgrState && state.mgrState.suggestions) || [];
  const blocked = attnBlocked();
  await Promise.all(sugg.map((s) => api(`/api/manager/suggestions/${s.id}`, { method: 'POST', body: { approve: true } })));
  if (blocked.length && await confirmDlg(
    `Re-run ${blocked.length} permission-blocked card${blocked.length > 1 ? 's' : ''} with bypassPermissions? It skips every permission prompt for ${blocked.length > 1 ? 'them' : 'it'}.`,
    { confirmLabel: '⚡ Bypass & re-run', danger: true },
  )) {
    for (const t of blocked) {
      const r = await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { permissionMode: 'bypassPermissions' } });
      if (!r.error) await api(`/api/tasks/${t.id}/run`, { method: 'POST' });
    }
  }
  await Promise.all([loadManager(), loadTasks()]);
}));
$('#attnRejectAllBtn').addEventListener('click', (e) => withBusy(e.target, async () => {
  const sugg = (state.mgrState && state.mgrState.suggestions) || [];
  const blocked = attnBlocked();
  await Promise.all(sugg.map((s) => api(`/api/manager/suggestions/${s.id}`, { method: 'POST', body: { approve: false } })));
  await Promise.all(blocked.map((t) => api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { permissionBlocked: null } })));
  await Promise.all([loadManager(), loadTasks()]);
}));
