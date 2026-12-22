/* Pure DOM/formatting helpers with no app dependencies. Imported everywhere. */

export const $ = (s) => document.querySelector(s);

export function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// auto-scroll only when the reader is already pinned near the bottom
export const nearBottom = (box) => box.scrollHeight - box.scrollTop - box.clientHeight < 60;

export function relTime(ts) {
  if (!ts) return '';
  const s = Math.round((Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// Transcript clock: 24h HH:MM:SS, because "which of these greps took the four
// minutes" is the question a transcript timestamp actually answers.
export function fmtClock(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function fmtTok(n) {
  if (!n) return '0';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

// log timestamps: time-of-day today, date + time otherwise (no ambiguity after midnight)
export function fmtLogTs(ts) {
  const d = new Date(ts);
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString();
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtMs(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
}

// Schedule is a normalized object from the server: {kind:'interval',hours} or
// {kind:'daily',time}. Render it for the card badge and back into the "repeat"
// input's freeform form.
export function scheduleLabel(sc) {
  if (!sc) return '';
  if (sc.kind === 'interval') return `every ${sc.hours}h`;
  if (sc.kind === 'daily') return `daily ${sc.time}`;
  return '';
}
export function scheduleToInput(sc) {
  if (!sc) return '';
  if (sc.kind === 'interval') return `${sc.hours}h`;
  if (sc.kind === 'daily') return sc.time;
  return '';
}

// generic <select> populator (task modal, settings, manager config form)
export function fillSelect(sel, opts, value) {
  sel.innerHTML = '';
  for (const o of opts) {
    const opt = document.createElement('option');
    opt.value = o;
    opt.textContent = o === '' ? '(none)' : o;
    sel.appendChild(opt);
  }
  sel.value = value || opts[0] || '';
}

// ---------- model names ----------
// "claude-opus-5-5" -> "opus 5.5", "claude-haiku-4-5-20251001" -> "haiku 4.5",
// "claude-opus-5[1m]" -> "opus 5". An alias or an id in another shape comes
// back as it is: showing the raw id beats guessing a version. The lookahead
// keeps a date stamp ("claude-sonnet-4-20250514") from reading as a minor.
export function modelName(id) {
  const m = /(fable|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/i.exec(id || '');
  if (!m) return String(id || '');
  return `${m[1].toLowerCase()} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
}

// Statuses where modelUsed describes the work on the card. In Backlog and
// Queued it is left over from an earlier run, and the next one may differ.
const RAN = new Set(['running', 'stopping', 'review', 'done']);

// What a card should say about its model: the version that did the work once
// there is one, else what the card asks for.
export function cardModel(t) {
  return modelName((RAN.has(t.status) && t.modelUsed) || t.model || 'default');
}

// The CLI, not the board, decides what "opus" means, so the honest preview is
// what it meant on the newest run that asked for it by that name. Runs that
// fell back to another model down the ladder don't count.
export function lastRanAs(alias, tasks) {
  let best = null;
  for (const t of tasks || []) {
    if (t.model !== alias || !t.modelUsed) continue;
    if (alias !== 'default' && !t.modelUsed.includes(alias)) continue;
    if (!best || String(t.startedAt || '') > String(best.startedAt || '')) best = t;
  }
  return best ? best.modelUsed : null;
}

// fillSelect for models. Two differences: an alias shows the version it last
// ran as, and a card pinned to a full id keeps that id as an option. Without
// it the select went blank and saving the form reset the card to default.
export function fillModelSelect(sel, opts, value, tasks) {
  const all = value && !opts.includes(value) ? [...opts, value] : opts;
  fillSelect(sel, all, value);
  for (const o of sel.options) {
    const ran = lastRanAs(o.value, tasks);
    if (ran && o.value !== ran && o.value !== 'default') o.textContent = `${o.value} (last ran ${modelName(ran).split(' ').pop()})`;
  }
}

// palette matcher: 3 prefix > 2 substring > 1 in-order subsequence > 0 miss.
// q and text must already be lowercase.
export function fuzzyScore(q, text) {
  if (!q) return 1;
  if (text.startsWith(q)) return 3;
  if (text.includes(q)) return 2;
  let i = 0;
  for (const ch of text) if (ch === q[i] && ++i === q.length) return 1;
  return 0;
}

// trailing-edge debounce (board filter input)
export function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// rAF coalescer: N calls within one frame collapse into a single flush. The
// scheduler is injectable so tests can drive it without a real frame loop.
export function createCoalescer(flush, schedule) {
  const raf = schedule || ((cb) => requestAnimationFrame(cb));
  let pending = false;
  return () => {
    if (pending) return;
    pending = true;
    raf(() => { pending = false; flush(); });
  };
}

// One shared visually-hidden live region for dynamic announcements (attention
// count changes, badge updates) — created lazily from JS so index.html stays
// untouched. Uses the existing .sr-only class from style.css.
let liveRegion = null;
export function announce(msg) {
  if (typeof document === 'undefined') return;
  if (!liveRegion) {
    liveRegion = document.createElement('div');
    liveRegion.className = 'sr-only';
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    (document.body || document.documentElement).appendChild(liveRegion);
  }
  liveRegion.textContent = '';
  liveRegion.textContent = msg; // clear-then-set so a repeated message re-announces
}

// Key hints for the browser in front of the person. A Mac gets ⌘; anything
// else gets Ctrl, and Ctrl+` for the terminal (it has no ⌘J to press).
export const IS_MAC = typeof navigator !== 'undefined'
  && /Mac|iPhone|iPad/.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
export function keyLabel(text) {
  if (IS_MAC) return text;
  return String(text).replace(/⌘J/g, 'Ctrl+`').replace(/⌘↵/g, 'Ctrl+Enter').replace(/⌘/g, 'Ctrl ');
}
