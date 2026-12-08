/* Kungfu Kanban frontend — entry module.
 *
 * The app was split from one 2000-line script into ./js/*.js ES modules. This
 * file is the entry point (index.html loads it as <script type="module">): it
 * wires the cross-cutting keyboard handling and the board toolbar, then runs
 * the boot sequence. Importing it evaluates the whole dependency graph first
 * (state → util → api → deps/markdown → board → drawer/modals → chips →
 * manager → sse), so every module's own listeners/intervals are already
 * attached before the boot IIFE below runs — matching the old top-to-bottom
 * order of the single file. Module scripts are deferred, so the DOM is ready. */

import { state } from './js/state.js';
import { $, debounce, IS_MAC, keyLabel } from './js/util.js';
import { api } from './js/api.js';
import { render, loadTasks, setFilter, invalidateBoard } from './js/board.js';
import { closeDrawer } from './js/drawer.js';
import { closeTaskModal, closeImportModal, closeSettings, applyTerminalSetting } from './js/modals.js';
import { closeComposer } from './js/composer.js';
import { closeErrors, closeAttn, loadErrors, loadManager } from './js/manager.js';
import { applyCooldown, applyModelBlocks, renderNetChip, setServerOffline, renderHealth, renderUsage, setCliAuth } from './js/chips.js';
import { closePalette } from './js/palette.js'; // importing also wires the palette + global hotkeys
import { toggleTerminal } from './js/term.js';
import { connectSSE } from './js/sse.js';
import { loadContracts } from './js/contracts.js';

// ---------- Escape + focus trap for modals, the drawer, and dialogs ----------
const inTerminal = () => $('#termPanel').contains(document.activeElement);

document.addEventListener('keydown', (e) => {
  // ⌘J toggles the terminal, the way it does in every editor. Meta only —
  // Ctrl-J is a linefeed, and the shell has first claim on it. Windows and
  // Linux have no ⌘, so there the toggle is Ctrl+` (VS Code's terminal key).
  const macToggle = e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'j';
  const pcToggle = e.ctrlKey && !e.metaKey && !e.altKey && e.key === '`';
  if (macToggle || pcToggle) {
    e.preventDefault();
    toggleTerminal();
    return;
  }
  if (e.key === 'Escape') {
    // Escape belongs to whatever is running in the shell (vim, less, fzf) —
    // never to the drawer sitting behind the terminal panel.
    if (inTerminal()) return;
    if (document.querySelector('dialog.kk-dialog[open]')) return; // <dialog> closes itself
    if (!$('#paletteBackdrop').classList.contains('hidden')) { e.preventDefault(); closePalette(); }
    else if (!$('#modalBackdrop').classList.contains('hidden')) { e.preventDefault(); closeTaskModal(); }
    else if (!$('#composerBackdrop').classList.contains('hidden')) { e.preventDefault(); closeComposer(); }
    else if (!$('#importBackdrop').classList.contains('hidden')) { e.preventDefault(); closeImportModal(); }
    else if (!$('#settingsBackdrop').classList.contains('hidden')) { e.preventDefault(); closeSettings(); }
    else if (!$('#errorsBackdrop').classList.contains('hidden')) { e.preventDefault(); closeErrors(); }
    else if (!$('#attnBackdrop').classList.contains('hidden')) { e.preventDefault(); closeAttn(); }
    else if (!$('#drawer').classList.contains('hidden')) { e.preventDefault(); closeDrawer(); }
    return;
  }
  if (e.key !== 'Tab') return;
  // the drawer is a sibling of the backdrops — without it here, Tab escaped
  // into the board behind the open drawer. A backdrop modal (if any) sits on
  // top and traps first.
  const overlay = document.querySelector('.backdrop:not(.hidden) .modal')
    || document.querySelector('.drawer:not(.hidden)');
  if (!overlay) return;
  const foci = [...overlay.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!foci.length) return;
  const first = foci[0];
  const last = foci[foci.length - 1];
  if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) {
    e.preventDefault(); first.focus();
  }
});

// ---------- board filter ----------
// one render per pause in typing, not one full board pass per keystroke; the
// haystack itself is cached per task object inside board.js
const applyFilter = debounce((v) => {
  setFilter(v);
  render();
}, 120);
$('#filterInput').addEventListener('input', (e) => applyFilter(e.target.value.trim().toLowerCase()));
$('#filterClear').addEventListener('click', () => {
  $('#filterInput').value = '';
  setFilter('');
  render();
  $('#filterInput').focus();
});

// ---------- keys and wording for the machine in front of the person ----------
// The page was written on a Mac: ⌘K and ⌘J showed on Windows too. Runs once
// over the static page; text made later calls keyLabel() itself.
if (!IS_MAC) {
  for (const el of document.querySelectorAll('kbd, .pal-hint')) el.textContent = keyLabel(el.textContent);
  for (const el of document.querySelectorAll('[title]')) el.title = keyLabel(el.title);
}

// ---------- inline settings ----------
async function saveParallel(n) {
  const prev = state.config.settings.maxConcurrent || 2;
  n = Math.max(1, Math.min(8, parseInt(n, 10) || prev));
  $('#maxConcurrent').value = n;
  const shown = $('#parValue');
  if (shown) shown.textContent = n;
  const r = await api('/api/settings', { method: 'PUT', body: { maxConcurrent: n } });
  if (!r || r.error) {
    $('#maxConcurrent').value = prev;
    if (shown) shown.textContent = prev;
    return;
  }
  state.config.settings = r;
  invalidateBoard();
}
$('#maxConcurrent').addEventListener('change', (e) => saveParallel(e.target.value));
$('#parDown').addEventListener('click', () => saveParallel((state.config.settings.maxConcurrent || 2) - 1));
$('#parUp').addEventListener('click', () => saveParallel((state.config.settings.maxConcurrent || 2) + 1));

// ---------- boot: visible loading + a real error state ----------
function bootError(msg) {
  $('#board').innerHTML = `
    <div class="dojo-empty boot-state">
      <h3>Can't reach the board</h3>
      <p class="boot-err"></p>
      <div class="empty-actions"><button class="primary" onclick="location.reload()">↻ Retry</button></div>
    </div>`;
  $('#board').classList.add('is-empty');
  $('#board').querySelector('.boot-err').textContent = msg;
}

(async () => {
  $('#board').innerHTML = '<div class="dojo-empty boot-state"><p class="boot-msg">contacting the board…</p></div>';
  $('#board').classList.add('is-empty');
  let cfg;
  try {
    cfg = await api('/api/config', { quiet: true });
  } catch (e) {
    cfg = { error: String(e.message || e) };
  }
  if (!cfg || cfg.error || !cfg.settings) {
    bootError(cfg && cfg.error ? cfg.error : 'the server did not answer — is it running?');
    return;
  }
  state.config = cfg;
  $('#board').classList.remove('is-empty');
  $('#maxConcurrent').value = state.config.settings.maxConcurrent || 2;
  const parShown = state.config.settings.maxConcurrent || 2;
  $('#parValue').textContent = parShown;
  $('#parallelReadout').textContent = parShown;
  applyCooldown(state.config.cooldownUntil || 0);
  setServerOffline(!!state.config.offline);
  setCliAuth(!!state.config.cliLoggedOut);
  renderNetChip();
  applyModelBlocks(state.config.modelBlocks || {});
  applyTerminalSetting();
  connectSSE(); // handlers exist before an early event can land
  if (!(await loadTasks())) { bootError('loaded config, but the task list failed — retry?'); return; }
  loadContracts(); // uses: badges need the list, not just the Contracts tab
  renderHealth();
  renderUsage();
  loadErrors();
  loadManager();
})();

// minimal service worker: makes "add to home screen" a real PWA (cached shell
// when offline); it never intercepts /api/, so live data stays live
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  // When a NEW shell version takes control (board self-update, deploy), the
  // page it claimed is still running the old cached modules — reload once so
  // the fresh shell actually shows. First-ever install (no prior controller)
  // must not reload; the page it claimed was served straight from network.
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    reloadWhenIdle();
  });
}

// Reload for the new shell only when no overlay is open — an open modal or
// drawer may hold un-submitted text (skipWaiting+claim fires this in EVERY
// tab), and one more session on the old coherent shell is exactly what the
// versioned cache guarantees is safe.
function reloadWhenIdle() {
  const busy = document.querySelector('.backdrop:not(.hidden)')
    || !$('#drawer').classList.contains('hidden')
    || document.querySelector('dialog.kk-dialog[open]');
  if (!busy) location.reload();
  else setTimeout(reloadWhenIdle, 2000);
}
