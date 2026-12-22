/* Status chips and their timers: subscription cooldown + model-block, theme
 * toggle, offline awareness, the 5-hour usage chip, and system health. */

import { $, esc, fmtTok, fmtMs, modelName } from './util.js';
import { api, confirmDlg, alertDlg } from './api.js';
import { loadTasks } from './board.js';

// ---------- subscription cooldown + model fallback chips ----------
let cooldownUntil = 0;
let modelBlocks = {};
export function applyCooldown(until) {
  cooldownUntil = until || 0;
  tickCooldown();
}
export function applyModelBlocks(blocks) {
  modelBlocks = blocks || {};
  tickCooldown();
}
function tickCooldown() {
  const chip = $('#cooldownChip');
  const ms = cooldownUntil - Date.now();
  if (ms <= 0) chip.classList.add('hidden');
  else {
    $('#cooldownTimer').textContent = fmtMs(ms);
    chip.classList.remove('hidden');
  }

  const mchip = $('#modelChip');
  const active = Object.entries(modelBlocks).filter(([, until]) => until > Date.now());
  if (!active.length) mchip.classList.add('hidden');
  else {
    $('#modelChipText').textContent = active
      .map(([m, until]) => `${m} ${fmtMs(until - Date.now())}`)
      .join(' · ');
    mchip.classList.remove('hidden');
  }
}
setInterval(tickCooldown, 1000);

// Clearing is for when the limit no longer applies (new CLI login, upgraded
// plan) — otherwise the next launch re-trips the same wall and re-parks.
$('#cooldownClear').addEventListener('click', async () => {
  const ok = await confirmDlg(
    'Clear the cooldown? Only do this if the limit no longer applies (logged into another account or upgraded your plan) — otherwise the next launch just re-trips it. Queued cards launch immediately.'
  );
  if (!ok) return;
  await api('/api/cooldown/clear', { method: 'POST' });
  // The server broadcasts cooldown:0 over SSE, which hides the chip.
});

// ---------- theme ----------
export function paintThemeToggle() {
  const light = document.documentElement.dataset.theme === 'light';
  const btn = $('#themeToggle');
  btn.textContent = light ? '☾' : '☀';
  btn.title = light ? 'Enter the night dojo' : 'Enter the day dojo';
  btn.setAttribute('aria-pressed', light ? 'true' : 'false');
  // appearance.js owns theme-color (it has to read the live --paper-0, which a
  // background tone changes). Lazy import for the same reason as setTheme
  // below: the two modules are a cycle, so nothing may run at module scope.
  import('./appearance.js').then((m) => m.paintThemeColor());
}
// The header toggle is a shortcut for the Appearance pane's theme setting —
// both write the same stored look (imported lazily to keep the module cycle
// evaluation-safe: the call only happens on click, long after both load).
$('#themeToggle').addEventListener('click', async () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  const { setTheme } = await import('./appearance.js');
  setTheme(next);
  paintThemeToggle();
});
paintThemeToggle();

// ---------- offline awareness ----------
// Chip shows when either this browser has no network or the server reports
// the internet down (a card died on a connectivity error).
let serverOffline = false;
export function setServerOffline(v) {
  serverOffline = !!v;
}
// 🔐 chip: the Claude CLI on this Mac is logged out — auto flow paused
export function setCliAuth(blocked) {
  $('#cliAuthChip').classList.toggle('hidden', !blocked);
}
export function renderNetChip() {
  $('#netChip').classList.toggle('hidden', navigator.onLine && !serverOffline);
}
window.addEventListener('offline', renderNetChip);
window.addEventListener('online', () => {
  renderNetChip();
  loadTasks(); // close the gap the outage left
});

// ---------- 5-hour usage chip ----------
export async function renderUsage() {
  const u = await api('/api/usage');
  if (!u || u.output === undefined) return;
  const chip = $('#usageChip');
  const txt = $('#usageChipText');
  const meter = $('#usageMeter');
  const pctEl = $('#usagePct');
  const paintMeter = (pct) => {
    if (meter) meter.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (pctEl) {
      pctEl.textContent = `${pct}%`;
      pctEl.classList.remove('hidden');
    }
  };
  if (u.blocked) {
    txt.textContent = 'paused';
    chip.classList.remove('warn');
    chip.classList.add('bad');
    paintMeter(100);
  } else if (u.budgetTokens > 0) {
    const pct = Math.round((u.output / u.budgetTokens) * 100);
    txt.textContent = fmtTok(u.output);
    chip.classList.toggle('warn', pct >= 70 && pct < 90);
    chip.classList.toggle('bad', pct >= 90);
    paintMeter(pct);
  } else {
    txt.textContent = fmtTok(u.output);
    chip.classList.remove('warn', 'bad');
    if (meter) meter.style.width = '0';
    if (pctEl) pctEl.classList.add('hidden');
  }
  chip.classList.remove('hidden');
  const bd = $('#usageBreakdown');
  bd.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'usage-grid';
  const stats = [
    [fmtTok(u.output), 'out tok', ''],
    [fmtTok(u.input), 'in tok', ''],
    [fmtTok(u.cacheRead), 'cached', ''],
    [String(u.turns), 'turns', ''],
  ];
  if (u.budgetTokens > 0) {
    const left = Math.max(0, u.budgetTokens - u.output);
    const pct = Math.round((u.output / u.budgetTokens) * 100);
    stats.unshift([fmtTok(left), 'left (5h)', pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : 'ok']);
  }
  for (const [val, label, tone] of stats) {
    const s = document.createElement('div');
    s.className = 'u-stat';
    const b = document.createElement('b');
    b.textContent = val;
    if (tone) b.className = tone;
    const l = document.createElement('span');
    l.textContent = label;
    s.append(b, l);
    grid.appendChild(s);
  }
  bd.appendChild(grid);
  if (u.budgetTokens > 0) {
    const pct = Math.min(100, Math.round((u.output / u.budgetTokens) * 100));
    const bar = document.createElement('div');
    bar.className = 'u-bar';
    const fill = document.createElement('div');
    fill.className = 'u-fill' + (pct >= 90 ? ' bad' : pct >= 70 ? ' warn' : '');
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);
    bar.title = `${pct}% of your ${fmtTok(u.budgetTokens)} budget`;
    bd.appendChild(bar);
  }
  const models = Object.entries(u.byModel || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (models.length) {
    const row = document.createElement('div');
    row.className = 'u-models';
    for (const [m, n] of models) {
      const chip = document.createElement('span');
      chip.className = 'badge';
      chip.textContent = `${m} ${fmtTok(n)}`;
      row.appendChild(chip);
    }
    bd.appendChild(row);
  }
  const cap = document.createElement('span');
  cap.className = 'footnote';
  cap.textContent = 'all Claude Code on this computer · rolling 5-hour window';
  bd.appendChild(cap);
}
// don't burn refetches in background tabs; refresh on return instead
setInterval(() => { if (document.visibilityState === 'visible') renderUsage(); }, 5 * 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { renderUsage(); renderHealth(); }
});

// ---------- system status (claude CLI + gh health) ----------
// On phones the descriptive text collapses behind the dot cluster to save
// toolbar height (see .sys-text in style.css) — tapping it expands in place.
// Delegated because renderHealth() replaces #sysStatus's children on every poll.
$('#sysStatus').addEventListener('click', (e) => {
  if (!e.target.closest('.sys-summary')) return;
  const el = $('#sysStatus');
  const expanded = el.classList.toggle('expanded');
  const btn = el.querySelector('.sys-summary');
  if (btn) btn.setAttribute('aria-expanded', String(expanded));
});
export async function renderHealth() {
  const el = $('#sysStatus');
  const [h, v] = await Promise.all([api('/api/health'), api('/api/version')]);
  if (!h.claude) return; // auth redirect etc.
  const dot = (ok) => `<span class="sys-dot ${ok ? 'ok' : 'bad'}">●</span>`;
  // Loud only when the update brings a model: Claude Code ships almost daily,
  // and a warning that is always on stops being read.
  const cu = h.cliUpdate || {};
  const fresh = (cu.newModels || []).map((id) => modelName(id).replace(/^./, (c) => c.toUpperCase())).join(', ');
  const upTitle = fresh
    ? `Cards still run on older models. ${fresh} needs a newer Claude Code than the one installed (${cu.latest} is out). Click to update it.`
    : cu.behind
      ? `Claude Code ${cu.latest} is out. Click to update it (runs claude update).`
      : 'Update the Claude Code CLI in place (runs claude update)';
  const upBtn = h.claude.ok
    ? ` <button id="updateClaudeBtn" class="ghost mini${fresh ? ' warn' : ''}" title="${esc(upTitle)}">↑ ${fresh ? `get ${esc(fresh)}` : 'update'}</button>`
    : '';
  // "2.1.212 (Claude Code)" → "claude 2.1.212" — the parenthetical is noise here
  const claudeVer = `claude ${esc((h.claude.out || '').replace(/\s*\(.*\)$/, '') || '?')}`;
  const boardUpdBtn = v && v.version && v.updateAvailable
    ? ` <button id="updateBoardBtn" class="ghost mini warn" title="Your clone is ${v.behind} commit${v.behind > 1 ? 's' : ''} behind origin — pulls fast-forward and restarts the board">⬆ ${v.remoteVersion ? `v${esc(v.remoteVersion)}` : 'update'} available</button>`
    : '';
  const boardVer = v && v.version ? `kungfu v${esc(v.version)}` : '';
  // dots + update buttons sit outside .sys-text so they're always reachable
  // on phones — only the descriptive text collapses behind a tap there.
  const text = h.claude.ok && h.gh.ok
    ? `${boardVer ? boardVer + ' · ' : ''}${dot(true)} ${claudeVer} · ${dot(true)} gh`
    : (boardVer ? boardVer + ' · ' : '') + [
      h.claude.ok ? `${dot(true)} ${claudeVer}` : `${dot(false)} claude CLI not working — cards can't run`,
      h.gh.ok ? `${dot(true)} gh` : `${dot(false)} gh not authed — PR features off`,
    ].join(' · ');
  el.innerHTML = `<button type="button" class="sys-summary" aria-expanded="${el.classList.contains('expanded')}" aria-label="System status details">${dot(h.claude.ok)}<span class="sys-name">cli</span>${dot(h.gh.ok)}<span class="sys-name">gh</span></button><span class="sys-text">${text}</span>${boardUpdBtn}${upBtn}`;
  const gear = $('#settingsBtn');
  if (gear) gear.classList.toggle('has-update', !!(v && v.version && v.updateAvailable));
  const bb = $('#updateBoardBtn');
  if (bb) bb.addEventListener('click', async () => {
    if (!(await confirmDlg('Update the board to the latest code? It pulls from origin and restarts itself (blocked while cards are running). Under plain `npm start` the server stops instead — restart it after.', { confirmLabel: '⬆ Update' }))) return;
    bb.disabled = true;
    bb.textContent = '⬆ updating…';
    const r = await api('/api/system/update-board', { method: 'POST', quiet: true });
    if (r.error) {
      await alertDlg(`Update failed: ${r.error}`);
      renderHealth();
      return;
    }
    bb.textContent = '⬆ restarting…';
    // launchd throttles respawns (~10s) — poll until the server is back
    const poll = setInterval(async () => {
      try {
        const res = await fetch('/api/config');
        if (res.ok || res.status === 302 || res.status === 401) {
          clearInterval(poll);
          location.reload();
        }
      } catch {}
    }, 3000);
  });
  const ub = $('#updateClaudeBtn');
  if (ub) ub.addEventListener('click', async () => {
    if (!(await confirmDlg('Update the Claude Code CLI now? Running agents finish on the old version; new runs use the new one.', { confirmLabel: '↑ Update' }))) return;
    ub.disabled = true;
    ub.textContent = '↑ updating…';
    const r = await api('/api/system/update-claude', { method: 'POST', quiet: true });
    const after = r.ok ? await renderHealth() : null;
    // Homebrew's plain claude-code cask trails by days, so an update can
    // succeed and still leave the new model out of reach. Say so.
    const short = after && after.cliUpdate && after.cliUpdate.newModels.length
      ? '\n\nThis version is still too old for the new models. On Homebrew, the claude-code@latest cask gets releases sooner than claude-code.'
      : '';
    await alertDlg(r.ok ? (r.output || 'Updated.') + short : `Update failed: ${r.error || 'unknown error'}`);
    if (!r.ok) renderHealth();
  });
  return h;
}
// the tooltip promises "checked every few minutes" — keep that promise
// (visible tabs only; the visibilitychange handler above catches the return)
setInterval(() => { if (document.visibilityState === 'visible') renderHealth(); }, 5 * 60_000);
