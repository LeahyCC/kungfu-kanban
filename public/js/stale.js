/* Which contracts has a card fallen behind? No DOM and no imports, so board.js,
 * drawer.js and node --test can all use it. */

// Mirrors lib/stale.js's entries(), keep both in sync.
export function staleEntries(task, contracts) {
  const used = task && Array.isArray(task.contractsUsed) ? task.contractsUsed : [];
  if (!used.length) return [];
  const latest = new Map((Array.isArray(contracts) ? contracts : []).map((c) => [c.name, c]));
  const uses = Array.isArray(task.uses) ? task.uses : [];
  const out = [];
  for (const u of used) {
    if (!u) continue;
    const c = latest.get(u.name);
    if (!c || !(c.version > u.version)) continue;
    const pinned = uses.some((x) => !!x && x.name === u.name && x.version !== null && x.version !== undefined);
    out.push({
      name: u.name,
      builtVersion: u.version,
      latestVersion: c.version,
      breaking: !pinned && u.version < (c.lastBreaking || 0),
      pinned,
    });
  }
  return out;
}

// The tooltip the tile badge and the drawer chip share.
export function staleTitle(e) {
  const built = `Built against ${e.name} v${e.builtVersion}. v${e.latestVersion} is out`;
  if (e.breaking) return `${built} and breaks it: re-run or send a follow-up to rebuild.`;
  if (e.pinned) return `This card is pinned to ${e.name} v${e.builtVersion}. v${e.latestVersion} is out: no rebuild needed.`;
  return `${built} and is compatible: no rebuild needed.`;
}
