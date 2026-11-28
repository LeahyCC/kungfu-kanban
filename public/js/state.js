/* Kungfu Kanban frontend — shared state + board-shape constants.
 *
 * The four cross-module mutables live on one exported `state` object rather
 * than as `export let` bindings: ES modules forbid an importer reassigning an
 * imported binding, and the SSE dispatcher does `state.tasks = state.tasks
 * .filter(...)`. Every module reads/writes `state.tasks`/`state.config`/etc.
 * through this single shared object reference. Section-private state stays in
 * its owning module. */

export const COLUMNS = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'queued', label: 'Queued' },
  { key: 'running', label: 'Running' },
  { key: 'review', label: 'Review' },
  { key: 'done', label: 'Done' },
];
// statuses that render inside the "running" column
export const RUNNING_LIKE = { running: 1, stopping: 1 };

// Context-window size the ctx % is measured against. All current Claude Code
// models ship a 200k window; adjust here if that changes.
export const CTX_WINDOW = 200_000;

export const state = {
  config: { models: [], efforts: [], permissionModes: [], skills: [], agents: [], settings: {} },
  tasks: [],
  editingId: null,
  drawerId: null,
  mgrState: null,
  // Newest version of every contract (GET /api/contracts), loaded at boot and
  // on each 'contracts' event; deps.js reads it to tell whether a `uses:` is met.
  contracts: [],
  // Last known board version (max task.v seen over SSE, or X-Board-Version
  // from a conditional GET). 0 = version support not yet detected — loadTasks
  // then does a plain full fetch, exactly like before.
  boardV: 0,
};

// Optimistic-mutation registry. While a PATCH/POST is in flight, an SSE echo
// carrying the PRE-mutation revision must not clobber the optimistic local
// state. Only meaningful when the server stamps task.v; with v absent every
// event applies (today's eventual-consistency behavior). base records the v
// stamped BEFORE the optimistic mutation; an echo with v <= base is stale.
export const optimistic = {
  base: new Map(), // taskId → pre-mutation v
  note(id, task) {
    if (task && task.v !== undefined && !this.base.has(id)) this.base.set(id, task.v);
  },
  isStaleEcho(id, v) {
    if (v === undefined) return false; // no version support → keep today's behavior
    const b = this.base.get(id);
    return b !== undefined && v <= b;
  },
  clear(id) { this.base.delete(id); },
};

// task.published logs every version a card published; the card tile and drawer
// care about the newest one per contract name, in first-published order.
export function latestPublished(task) {
  const byName = new Map();
  for (const p of (task && Array.isArray(task.published)) ? task.published : []) {
    if (!p || typeof p.name !== 'string') continue;
    const seen = byName.get(p.name);
    if (!seen || p.version > seen.version) byName.set(p.name, p);
  }
  return [...byName.values()];
}

// The Contracts tab's version picker, newest first. `versions` is what a
// contract read returns; an older server sends none, which leaves plain numbers.
// `latest` comes from the list and can be ahead of `versions` until the next
// read, so a number with no entry still gets an option.
export function versionOptions(versions, latest) {
  const known = new Map((Array.isArray(versions) ? versions : []).map((v) => [v.version, v]));
  const top = Math.max(latest, ...known.keys());
  const options = [];
  for (let v = top; v >= 1; v--) {
    let label = v === top ? `v${v} (latest)` : `v${v}`;
    const compat = known.get(v)?.compat;
    if (compat) label += compat.breaking ? ' · breaking' : ' · compatible';
    if (compat && !compat.breaking && compat.manual) label += ' (by hand)';
    options.push({ version: v, label });
  }
  return options;
}

// One line on how a version relates to the one before it, or '' when there is
// nothing to say (version 1, or no compatibility data). The reason quotes
// contract text, so callers must render this as plain text.
export function verdictLine(versions, version) {
  const compat = Array.isArray(versions) ? versions.find((v) => v.version === version)?.compat : null;
  if (!compat) return '';
  const lead = compat.breaking ? 'Breaking change from' : 'Compatible with';
  return `${lead} v${version - 1}: ${compat.reason}`;
}

// What the button beside the verdict line does: 'mark' a breaking version as
// compatible, 'undo' a hand mark, or null when the checker's own answer was
// compatible (or there is no verdict) and there is nothing to change.
export function compatAction(versions, version) {
  const compat = Array.isArray(versions) ? versions.find((v) => v.version === version)?.compat : null;
  if (!compat) return null;
  if (compat.breaking) return 'mark';
  return compat.manual ? 'undo' : null;
}

// Slim SSE projections omit the heavy text fields (prompt, resultText,
// acceptanceCriteria) and carry full:false — merge those shallowly over the
// cached task so the omitted fields survive. Full payloads (no flag, e.g. the
// current un-slimmed server) replace wholesale, matching the old behavior.
export function mergeTaskPayload(existing, incoming) {
  if (!existing || incoming.full !== false) return incoming;
  return { ...existing, ...incoming };
}
