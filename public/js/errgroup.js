/* Folds the error tracker's open entries: the same failure on several cards is
 * one problem, and six "Filename too long" rows used to need six clicks.
 * No imports and no DOM, so tests can load it on its own. */

// Same kind, and the same text once quoted paths, card ids and numbers are
// taken out.
export function errGroupKey(e) {
  const text = String((e && e.text) || '')
    .replace(/'[^']*'|"[^"]*"/g, '…')
    .replace(/kanban-[0-9a-f]{8}/g, '…')
    .replace(/\d+/g, '#')
    .slice(0, 160);
  return `${(e && e.kind) || ''}|${text}`;
}

// Groups in first-seen order, each an array of entries.
export function groupErrors(list) {
  const groups = new Map();
  for (const e of list || []) {
    const k = errGroupKey(e);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  return [...groups.values()];
}
