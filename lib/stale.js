// Which cards were built against a contract that has since moved on. Nothing is
// stored on the card: it is worked out every time from task.contractsUsed (what
// the last launch got) and the contracts list, so it cannot drift, and the next
// launch clears it just by recording what it got.
const { state, appendTranscript } = require('./store');
const deps = require('./deps');
const { broadcast } = require('./bus');
const notifier = require('./notify');

// One { name, builtVersion, latestVersion, breaking, pinned } per contractsUsed
// entry that has a newer version. `lastBreaking` is the highest version of the
// name that broke compatibility; a list without it reads as 0. A pinned card
// asked for that exact version and a rebuild would hand it the same one, so it
// is never reported as broken.
// Mirrors public/js/stale.js's staleEntries(), keep both in sync.
function entries(task, contractList) {
  const used = task && Array.isArray(task.contractsUsed) ? task.contractsUsed : [];
  if (!used.length) return [];
  const latest = new Map((Array.isArray(contractList) ? contractList : []).map((c) => [c.name, c]));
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

// Called once for each new contract version. A compatible one says nothing. A
// breaking one leaves a note on every unshipped card it breaks and sends one
// notification for all of them. A card waiting on its PR merge counts as
// unshipped: there is still time to rebuild it. A queued card is skipped: it
// resolves its contracts again at launch, so there is nothing for anyone to do.
function announce(contract, contractList) {
  if (!contract || !contract.compat || !contract.compat.breaking) return;
  const titles = [];
  for (const task of state.tasks) {
    if (task.status === 'queued') continue;
    if (task.status === 'done' && !deps.prUnshipped(task)) continue;
    const hit = entries(task, contractList).find((e) => e.name === contract.name && e.breaking);
    if (!hit) continue;
    const text = `contract ${hit.name} v${hit.latestVersion} is out and breaks v${hit.builtVersion}, `
      + 'which this card was built against. Re-run it or send a follow-up to rebuild.';
    appendTranscript(task.id, { kind: 'init', text });
    broadcast({ type: 'output', taskId: task.id, entry: { kind: 'init', text } });
    titles.push(task.title);
  }
  if (!titles.length) return;
  const cards = `${titles.length} card${titles.length === 1 ? '' : 's'}`;
  notifier.notify(
    `Contract ${contract.name} v${contract.version} breaks ${cards}`,
    `${cards} to rebuild: ${titles.join(' · ')}`,
  );
}

module.exports = { entries, announce };
