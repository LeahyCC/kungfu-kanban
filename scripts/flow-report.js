#!/usr/bin/env node
// How long cards wait, how often they are sent back, and how long they sit
// between done and merged, split by whether a card waited on a contract, on
// another card, or on neither. Read-only:
// parses the data files directly instead of requiring lib/store, whose boot
// sweep deletes orphan transcripts and would be a surprising side effect for a
// report. Cards from before lib/transitions.js lack the new fields; their cells
// stay blank rather than guessing.
const fs = require('fs');
const path = require('path');
const { readArchiveFile } = require('../lib/archive-file');

const DATA_DIR = process.env.KFK_DATA_DIR || path.join(__dirname, '..', 'data');

function readCards() {
  let live = [];
  try {
    live = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tasks.json'), 'utf8'));
  } catch {}
  const archived = readArchiveFile(path.join(DATA_DIR, 'archive.jsonl'));
  const seen = new Set();
  return [...live, ...archived].filter((t) => {
    if (!t || typeof t !== 'object' || seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

// Milliseconds from `from` to `to`, or null when either is missing or
// unparsable, or the order is backwards. A backwards pair means the card went
// round again (sent back, then re-queued or re-done), so the two stamps belong
// to different laps and subtracting them would invent a number.
function gap(from, to) {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function fmtDuration(ms) {
  if (ms == null) return '';
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return `${Math.round(ms / 1000)}s`;
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ${mins % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const isCount = (n) => Number.isInteger(n) && n >= 0;

const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
const ref = (c) => `${c.name}@${c.version}`;

// contractsUsed is what the last launch really got, so it wins over `uses`,
// which only says what was asked for and may not be pinned.
function contractText(t) {
  const used = list(t.contractsUsed);
  const asked = used.length ? used : list(t.uses);
  return [
    ...asked.map((c) => `uses ${c.version == null ? c.name : ref(c)}`),
    ...list(t.published).map((c) => `pub ${c.name} v${c.version}`),
  ].join('; ');
}

// Which card published each contract version.
function publisherIndex(cards) {
  const index = new Map();
  for (const t of cards) {
    for (const c of list(t.published)) index.set(ref(c), t);
  }
  return index;
}

// How much earlier a card started than the publishers' PRs merged. The smallest
// gap across its contracts is reported. If any one of them has no positive gap
// (unknown or unmerged publisher, or merged before the start) the smallest is
// zero or unknowable, so the card gets no number at all.
function headStart(t, publishers) {
  const gaps = list(t.contractsUsed).map((c) => {
    const publisher = publishers.get(ref(c));
    // A re-run can use what the card itself published earlier; nobody waited.
    if (!publisher || publisher === t) return null;
    return gap(t.firstStartedAt, publisher.prMergedAt);
  });
  return gaps.length && gaps.every((ms) => ms > 0) ? Math.min(...gaps) : null;
}

// A card with both kinds of wait counts as `uses`: it is a card that used a
// contract, which is the thing being compared.
function waitGroup(t) {
  if (list(t.contractsUsed).length || list(t.uses).length) return 'uses';
  return list(t.deps).length ? 'after' : 'none';
}

function groupTotals(members) {
  const waits = members.map((m) => m.row.waitMs).filter((ms) => ms != null);
  const heads = members.map((m) => m.row.headStartMs).filter((ms) => ms != null);
  const followUps = members.map((m) => (isCount(m.card.followUps) ? m.card.followUps : 0));
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  return {
    cards: members.length,
    medianWaitMs: median(waits),
    waitCount: waits.length,
    medianHeadStartMs: median(heads),
    headStartCount: heads.length,
    followUps: sum(followUps),
    followUpCards: followUps.filter((n) => n > 0).length,
    sendBacks: sum(members.map((m) => (isCount(m.card.sendBacks) ? m.card.sendBacks : 0))),
  };
}

const GROUP_LABELS = { uses: 'Waited with uses', after: 'Waited with after', none: 'No waiting' };

const plural = (n) => `${n} ${n === 1 ? 'card' : 'cards'}`;

function groupLine(key, g) {
  const med = (ms, n) => (n ? `${fmtDuration(ms)} (${plural(n)})` : 'n/a');
  const head = key === 'uses' ? `median head start ${med(g.medianHeadStartMs, g.headStartCount)}; ` : '';
  return `${GROUP_LABELS[key]}: ${plural(g.cards)}. Median queued wait ${med(g.medianWaitMs, g.waitCount)}; ${head}` +
    `follow-ups ${g.followUps} on ${plural(g.followUpCards)}; send-backs ${g.sendBacks}.`;
}

// Pure: cards in, display rows and totals out. `waitMs` / `mergeMs` /
// `headStartMs` ride along on each row so callers (and tests) can read the raw
// numbers.
function summarize(cards) {
  const publishers = publisherIndex(cards);
  const members = { uses: [], after: [], none: [] };
  const have = { firstQueuedAt: 0, firstStartedAt: 0, doneAt: 0, followUps: 0, sendBacks: 0, deps: 0 };
  const waits = [];
  const merges = [];
  const rows = cards.map((t) => {
    if (t.firstQueuedAt) have.firstQueuedAt++;
    if (t.firstStartedAt) have.firstStartedAt++;
    if (t.doneAt) have.doneAt++;
    if (isCount(t.followUps)) have.followUps++;
    if (isCount(t.sendBacks)) have.sendBacks++;
    const hadDeps = Array.isArray(t.deps) ? t.deps.length > 0 : null;
    if (hadDeps) have.deps++;
    // First queue entry to first start: queuedAt/startedAt are per lap, so a
    // re-park or a re-run from Review would make them describe the wrong wait.
    const waitMs = gap(t.firstQueuedAt, t.firstStartedAt);
    const mergeMs = gap(t.doneAt, t.prMergedAt);
    if (waitMs != null) waits.push(waitMs);
    if (mergeMs != null) merges.push(mergeMs);
    const headStartMs = headStart(t, publishers);
    const row = {
      title: String(t.title || '').slice(0, 50),
      // t.error lingers after a card is approved or merged, so only a card
      // still waiting in Review is really "in error".
      status: t.error && t.status === 'review' ? 'error' : (t.status || '?'),
      queuedWait: fmtDuration(waitMs),
      deps: hadDeps == null ? '?' : hadDeps ? 'yes' : 'no',
      followUps: isCount(t.followUps) ? t.followUps : '',
      sendBacks: isCount(t.sendBacks) ? t.sendBacks : '',
      doneToMerged: fmtDuration(mergeMs),
      contracts: contractText(t),
      headStart: fmtDuration(headStartMs),
      waitMs,
      mergeMs,
      headStartMs,
    };
    members[waitGroup(t)].push({ card: t, row });
    return row;
  });
  const groups = Object.fromEntries(Object.entries(members).map(([key, m]) => [key, groupTotals(m)]));
  const totals = {
    cards: cards.length,
    have,
    medianWaitMs: median(waits),
    waitCount: waits.length,
    medianMergeMs: median(merges),
    mergeCount: merges.length,
    groups,
  };
  const med = (ms, n) => (n ? `${fmtDuration(ms)} (${n} cards)` : 'n/a');
  const line = `${totals.cards} cards. With firstQueuedAt ${have.firstQueuedAt}, firstStartedAt ${have.firstStartedAt}, doneAt ${have.doneAt}, ` +
    `followUps ${have.followUps}, sendBacks ${have.sendBacks}, deps ${have.deps}. ` +
    `Median queued wait ${med(totals.medianWaitMs, totals.waitCount)}; ` +
    `median done to merged ${med(totals.medianMergeMs, totals.mergeCount)}.`;
  const groupLines = Object.entries(groups)
    .filter(([, g]) => g.cards)
    .map(([key, g]) => groupLine(key, g));
  return { rows, totals, line, groupLines };
}

function main() {
  const cards = readCards();
  if (!cards.length) {
    console.log(`No cards found in ${DATA_DIR}.`);
    return;
  }
  const { rows, line, groupLines } = summarize(cards);
  console.table(rows.map(({ waitMs, mergeMs, headStartMs, ...shown }) => shown));
  console.log([line, ...groupLines].join('\n'));
}

if (require.main === module) main();
module.exports = { summarize };
