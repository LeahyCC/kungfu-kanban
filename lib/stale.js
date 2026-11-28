// Which cards were built against a contract that has since moved on. Nothing is
// stored on the card: it is worked out every time from task.contractsUsed (what
// the last launch got) and the contracts list, so it cannot drift, and the next
// launch clears it just by recording what it got.
const { state, appendTranscript } = require('./store');
const deps = require('./deps');
const contracts = require('./contracts');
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

// The entries that must stop a merge. A compatible or pinned one never does.
function mergeBlock(task, contractList) {
  return entries(task, contractList).filter((e) => e.breaking);
}

// The browser prints the same sentence before asking: the rule is written out in
// docs/merge-gate.md, so change both together.
function blockReason(blocking) {
  if (!blocking.length) return '';
  const parts = blocking.map((e) => `${e.name} v${e.builtVersion}, v${e.latestVersion} is out and breaks it`);
  return `Cannot merge: built against ${parts.join('; ')}. Rebuild the card first.`;
}

// The one gate every merge path asks. A card built against no contract returns
// before the index is read, so a damaged index cannot hold up unrelated cards.
// For a card that did use one, "cannot check" blocks: the same rule as
// lib/compat.js, where not sure counts as breaking. A caller checking many cards
// can pass the list it already read; without one the index is read for this card.
function mergeCheck(task, contractList) {
  const used = task && Array.isArray(task.contractsUsed) ? task.contractsUsed : [];
  if (!used.length) return { blocked: false, reason: '', stale: [] };
  try {
    const stale = mergeBlock(task, contractList || contracts.list());
    return { blocked: stale.length > 0, reason: blockReason(stale), stale };
  } catch {
    return {
      blocked: true,
      reason: 'Cannot merge: the contracts index could not be read, so this card cannot be checked.',
      stale: [],
    };
  }
}

// Why the newest breaking version after `builtVersion` broke. The agent can work
// without it (the new text is in its prompt), so a contract that cannot be read
// must not fail the rebuild request.
function breakingReason(name, builtVersion) {
  try {
    const hit = contracts.get(name).versions
      .filter((v) => v.version > builtVersion && v.compat && v.compat.breaking)
      .pop(); // versions come oldest first
    if (hit) return hit.compat.reason.slice(0, 200);
  } catch {}
  return 'the reason could not be read';
}

// The follow-up that tells a card's agent to catch up. It carries no contract
// text: a resumed run already appends the current one (startResume in runner.js).
function rebuildMessage(blocking) {
  const changes = blocking.map((e) => `Contract \`${e.name}\` moved from v${e.builtVersion}, which you built against, `
    + `to v${e.latestVersion}. The change is breaking: ${breakingReason(e.name, e.builtVersion)}.`);
  return [
    ...changes,
    'The current text of each contract is at the end of this message. Update your work on this branch to match it, '
      + 'run the tests, then commit and push to the same branch and the same PR. Do not open a new PR.',
  ].join('\n\n');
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

module.exports = { entries, announce, mergeBlock, blockReason, mergeCheck, rebuildMessage };
