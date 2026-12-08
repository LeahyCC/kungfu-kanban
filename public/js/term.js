/* Built-in terminal: a real shell (your $SHELL, your ~/.zshrc, your prompt) on
 * a server-side pty, rendered by xterm.js in a bottom panel.
 *
 * Session lifetime is the SERVER's, not the tab's — closing the panel or
 * reloading the board leaves the shell running, and reopening reattaches with
 * scrollback. That is the whole point of not running a terminal in the tab:
 * `npm test` keeps going while you go read a card.
 *
 * Wire protocol (see server.js): SSE for output, POST for keystrokes, both
 * base64 — terminal bytes are binary, and a partial UTF-8 sequence split across
 * two frames must survive to be reassembled by xterm's decoder.
 *
 * xterm.js is imported on demand, so a board that never opens the terminal
 * never downloads it. */

import { $, keyLabel } from './util.js';
import { api, toast } from './api.js';
import { state } from './state.js';

let term = null;      // xterm Terminal — one instance, moved between mounts
let fit = null;       // FitAddon
let es = null;        // EventSource for the attached session
let sessionId = null;
let loading = null;   // in-flight import() of xterm
let mount = null;     // the element currently holding term.element
let cardTermId = null; // the card whose drawer terminal is showing, if any

const panel = () => $('#termPanel');

// ---------- lazy xterm load ----------
async function loadXterm() {
  if (loading) return loading;
  loading = (async () => {
    if (!document.querySelector('link[data-xterm]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/vendor/xterm-css/xterm.css';
      link.dataset.xterm = '1';
      document.head.appendChild(link);
    }
    const [{ Terminal }, { FitAddon }] = await Promise.all([
      import('/vendor/xterm/xterm.mjs'),
      import('/vendor/xterm-fit/addon-fit.mjs'),
    ]);
    return { Terminal, FitAddon };
  })();
  return loading;
}

// The board's ink slab, wearing a terminal's 16 ANSI colours: the dojo palette
// (warm paper on dark ink, vermillion accent) rather than a generic green-on-
// black, so the panel reads as part of the board.
//
// The four surface entries are read from the slab tokens at open time, because
// a background tone redefines them and xterm takes a plain object, not vars —
// a fixed '#1A1714' here would leave a warm rectangle sitting inside a cool
// board. The 16 ANSI hues stay literal: they are terminal semantics, and they
// are already AA-verified against every tone's slab.
const THEME = {
  background: '#1A1714',
  foreground: '#ECE5D6',
  cursor: '#E0524A',
  cursorAccent: '#1A1714',
  selectionBackground: 'rgba(224, 82, 74, 0.32)',
  black: '#1A1714',
  red: '#E0524A',
  green: '#8FA96B',
  yellow: '#E0A33A',
  blue: '#6FA3D4',
  magenta: '#B98BC4',
  cyan: '#6FB3AE',
  white: '#ECE5D6',
  brightBlack: '#978F80',
  brightRed: '#E8776F',
  brightGreen: '#A8C285',
  brightYellow: '#EEBE63',
  brightBlue: '#8FBCE4',
  brightMagenta: '#CDA6D6',
  brightCyan: '#8FCAC5',
  brightWhite: '#FFF8EA',
};

// Resolved at open time, not import time, so a background tone picked in
// Settings is already on <html> when the terminal reads it.
const slab = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};
const theme = () => ({
  ...THEME,
  background: slab('--slab-bg', THEME.background),
  foreground: slab('--slab-text', THEME.foreground),
  cursorAccent: slab('--slab-bg', THEME.cursorAccent),
  black: slab('--slab-bg', THEME.black),
  white: slab('--slab-text', THEME.white),
});

// Keystrokes ride one POST each, and concurrent fetches have NO ordering
// guarantee — type fast enough (or hold a key down, or sit on a tailnet where
// the round trip is tens of ms) and "ls" arrives at the pty as "sl". Serialize
// them: one request in flight at a time, and everything typed while it is out
// coalesces into the next one, so a burst costs fewer requests, not more.
// Exported for the ordering test.
export function inputQueue(send) {
  let pending = '';
  let inFlight = false;
  return function push(data) {
    pending += data;
    if (inFlight) return;
    inFlight = true;
    (async () => {
      try {
        while (pending) {
          const chunk = pending;
          pending = '';
          await send(chunk);
        }
      } catch {
        // Losing the keystrokes of one failed request is bad; a wedged queue
        // — or an unhandled rejection every time the network hiccups — is
        // worse. api() has already surfaced the failure. Anything typed since
        // is still in `pending` and goes out with the next push.
      } finally {
        inFlight = false;
      }
    })();
  };
}

// Every resize is a SIGWINCH, and zsh redraws its prompt on one — so a resize
// that isn't actually a change costs a duplicated prompt line in the shell (and
// a pointless request). Opening the panel used to fire one every time, which is
// why reattaching to a session showed a stack of identical prompts.
let sentSize = '';
function sendResize() {
  if (!term || !sessionId) return;
  const size = `${sessionId}:${term.cols}x${term.rows}`;
  if (size === sentSize) return;
  sentSize = size;
  api(`/api/term/${sessionId}/resize`, {
    method: 'POST',
    body: { cols: term.cols, rows: term.rows },
    quiet: true,
  });
}

// A pane that hasn't laid out yet measures as a couple of pixels, and fit()
// happily turns that into a 2x1 terminal. Sending that to the pty is how the
// card terminal came up unreadable: zsh drew its prompt for two columns, and the
// cursor-up/erase sequences that followed wiped the screen. Nothing below this
// floor is a real terminal, so treat it as "not measurable yet" and let the
// ResizeObserver try again once the box has a size.
const MIN_COLS = 20;
const MIN_ROWS = 4;

function saneDims() {
  const cols = term && term.cols >= MIN_COLS ? term.cols : 80;
  const rows = term && term.rows >= MIN_ROWS ? term.rows : 24;
  return { cols, rows };
}

function refit() {
  if (!fit || !mount || !mount.isConnected || !mount.offsetParent) return;
  let proposed = null;
  try { proposed = fit.proposeDimensions(); } catch {}
  // Never resize a live shell down to a collapsed pane's dimensions.
  if (!proposed || !(proposed.cols >= MIN_COLS) || !(proposed.rows >= MIN_ROWS)) return;
  try { fit.fit(); } catch {}
  sendResize();
}

// One xterm instance, two homes: the board's bottom sheet and the open card's
// drawer. Moving its element is far less machinery than a second Terminal (and
// a second WebGL/canvas renderer), and you only ever look at one of them —
// switching reattaches to that surface's own server-side session, which is
// still running either way.
function mountInto(el) {
  if (!term || !el || mount === el) { mount = el || mount; return; }
  mount = el;
  el.appendChild(term.element);
}

// ---------- attach / detach ----------
function detach() {
  if (es) { es.close(); es = null; }
}

function attach(id) {
  detach();
  sessionId = id;
  es = new EventSource(`/api/term/${id}/stream`);
  es.onmessage = (ev) => {
    if (!term || !ev.data) return;
    // base64 → bytes: xterm takes a Uint8Array and does its own UTF-8 decoding,
    // which is what keeps a multi-byte glyph split across frames intact.
    const bin = atob(ev.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    term.write(bytes);
  };
  es.addEventListener('gone', () => {
    detach();
    if (term) term.write(`\r\n\x1b[38;5;245m[session no longer exists — ${keyLabel('⌘J')} again for a new one]\x1b[0m\r\n`);
    sessionId = null;
    renderTabs();
  });
  // EventSource reconnects on its own; a dead session answers with the 'gone'
  // event above, so there is nothing to babysit here.
  renderTabs();
}

// ---------- sessions ----------
async function newSession(cwd, label) {
  const r = await api('/api/term', {
    method: 'POST',
    body: { cwd, label, ...saneDims() },
  });
  if (r.error) return null;
  if (term) term.reset();
  attach(r.id);
  refit();
  return r;
}

async function renderTabs() {
  const bar = $('#termTabs');
  if (!bar) return;
  const r = await api('/api/term', { quiet: true });
  const list = (r && r.sessions) || [];
  bar.textContent = '';
  for (const s of list) {
    const b = document.createElement('button');
    b.className = `term-tab${s.id === sessionId ? ' active' : ''}${s.exited ? ' dead' : ''}`;
    b.textContent = s.label;
    b.title = s.cwd + (s.exited ? ' — ended' : '');
    b.addEventListener('click', () => {
      if (s.id === sessionId) return;
      if (term) term.reset();
      attach(s.id);
      refit();
      term.focus();
    });
    bar.appendChild(b);
  }
  const add = document.createElement('button');
  add.className = 'term-tab add';
  add.textContent = '＋';
  add.title = 'New shell in the default working directory';
  add.addEventListener('click', async () => {
    await newSession(state.config.settings.defaultCwd);
    if (term) term.focus();
  });
  bar.appendChild(add);
}

// ---------- one-time xterm construction ----------
// Returns false when xterm couldn't be loaded, so callers can put their own UI
// back rather than leaving an empty pane open.
async function ensureTerm(into) {
  if (term) { mountInto(into); return true; }
  let mods;
  try {
    mods = await loadXterm();
  } catch {
    toast('✕ could not load the terminal — is the server up to date? (npm i)');
    return false;
  }
  // Two callers racing the await above would each construct a Terminal, and the
  // second would win `term` while the first one's element stayed in the DOM —
  // writes then go to an instance nobody can see. Re-check after the await.
  if (term) { mountInto(into); return true; }
  {
    term = new mods.Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontSize: 13,
      // Prefer a Nerd Font when one is installed (starship's default prompt
      // leans on those glyphs), then fall back to the board's mono stack.
      fontFamily: '"JetBrainsMono Nerd Font", "MesloLGS NF", "FiraCode Nerd Font", ui-monospace, SFMono-Regular, Menlo, monospace',
      lineHeight: 1.2,
      scrollback: 10000,
      macOptionIsMeta: true,
      theme: theme(),
    });
    fit = new mods.FitAddon();
    term.loadAddon(fit);
    term.open(into);
    mount = into;
    const sendInput = inputQueue((chunk) => {
      // base64 so control bytes and pasted UTF-8 survive JSON transport intact
      const bytes = new TextEncoder().encode(chunk);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return api(`/api/term/${sessionId}/input`, { method: 'POST', body: { data: btoa(bin) }, quiet: true });
    });
    term.onData((data) => {
      if (!sessionId) return;
      sendInput(data);
    });
    term.onResize(() => sendResize());
    // One observer on the terminal's own element, so it follows the instance
    // from mount to mount instead of watching a container it has left.
    new ResizeObserver(() => refit()).observe(term.element);
  }
  return true;
}

// ---------- the board's bottom sheet ----------
export async function openTerminal({ cwd, label } = {}) {
  const p = panel();
  p.classList.remove('hidden');
  document.body.classList.add('term-open');
  if (!(await ensureTerm($('#termScreen')))) {
    p.classList.add('hidden');
    document.body.classList.remove('term-open');
    return;
  }
  mountInto($('#termScreen'));
  cardTermId = null;

  // Reattach to a live session when there is one and the caller didn't ask for
  // a specific directory; otherwise open a fresh shell there.
  if (cwd) {
    await newSession(cwd, label);
  } else if (!sessionId) {
    const r = await api('/api/term', { quiet: true });
    const live = ((r && r.sessions) || []).find((s) => !s.exited);
    if (live) attach(live.id);
    else await newSession(state.config.settings.defaultCwd);
  }
  refit();
  term.focus();
  renderTabs();
}

// ---------- a card's own shell, inside its drawer ----------
// The server picks the directory (the card's worktree when it has one) and
// hands back the card's existing session if it still has one, so closing and
// reopening a card lands you back in the same shell.
export async function openCardTerminal(taskId) {
  const box = $('#drawerTerm');
  if (!box) return;
  box.classList.remove('hidden');
  if (!(await ensureTerm($('#drawerTermScreen')))) {
    box.classList.add('hidden');
    return;
  }
  mountInto($('#drawerTermScreen'));
  cardTermId = taskId;

  // Measure before creating the pty where we can: a shell started at one size
  // and immediately resized redraws its prompt with size-dependent escapes
  // (starship emitted a cursor-up-44, whose erase-below then wiped the pane).
  // A frame lets the panel lay out; refit() refuses a degenerate measurement, so
  // a pane that still hasn't sized falls back to 80x24 and the ResizeObserver
  // corrects it — which beats handing the shell a 2x1 terminal.
  await new Promise((r) => requestAnimationFrame(r));
  refit();

  const r = await api(`/api/tasks/${taskId}/term`, { method: 'POST', body: saneDims() });
  if (r.error) { box.classList.add('hidden'); return; }
  // The pty was just created at these dimensions, so an immediate resize to the
  // same size is pure noise — and a SIGWINCH makes zsh redraw its prompt.
  sentSize = `${r.id}:${r.cols}x${r.rows}`;
  if (r.id !== sessionId) { term.reset(); attach(r.id); }
  // Say which tree you're in — a card's worktree is not its repo, and running
  // the tests in the wrong one is a confusing way to lose ten minutes.
  const path = $('#drawerTermPath');
  if (path) { path.textContent = r.cwd || ''; path.title = r.cwd || ''; }
  refit();
  term.focus();
}

export function closeCardTerminal() {
  const box = $('#drawerTerm');
  if (box) box.classList.add('hidden');
  if (cardTermId === null) return;
  cardTermId = null;
  // The shell keeps running server-side; we just stop listening to it.
  detach();
  sessionId = null;
}

export function isCardTerminalOpen(taskId) {
  return cardTermId !== null && (taskId === undefined || cardTermId === taskId);
}

export function closeTerminal() {
  // Deliberately does NOT kill the session — whatever is running keeps running,
  // and reopening reattaches. ✕ on the tab is how you actually end a shell.
  panel().classList.add('hidden');
  document.body.classList.remove('term-open');
  detach();
  sessionId = null;
}

export function isTerminalOpen() {
  return !panel().classList.contains('hidden');
}

export function toggleTerminal() {
  if (isTerminalOpen()) closeTerminal();
  else openTerminal();
}

// ---------- wiring ----------
$('#termToggle').addEventListener('click', () => toggleTerminal());
$('#drawerTermClose').addEventListener('click', () => closeCardTerminal());
$('#drawerTermKill').addEventListener('click', async () => {
  if (!sessionId || cardTermId === null) return closeCardTerminal();
  const dying = sessionId;
  const card = cardTermId;
  detach();
  sessionId = null;
  await api(`/api/term/${dying}`, { method: 'DELETE', quiet: true });
  if (term) term.reset();
  openCardTerminal(card); // a killed shell is replaced by a fresh one in the same tree
});
$('#termClose').addEventListener('click', () => closeTerminal());
$('#termKill').addEventListener('click', async () => {
  if (!sessionId) return closeTerminal();
  const dying = sessionId;
  detach();
  sessionId = null;
  await api(`/api/term/${dying}`, { method: 'DELETE', quiet: true });
  if (term) term.reset();
  const r = await api('/api/term', { quiet: true });
  const live = ((r && r.sessions) || []).find((s) => !s.exited);
  if (live) attach(live.id);
  else await newSession(state.config.settings.defaultCwd);
  renderTabs();
});
window.addEventListener('resize', () => refit());
