const { test } = require('node:test');
const assert = require('node:assert/strict');

const { summarize } = require('../scripts/flow-report');

const T = (min) => new Date(Date.UTC(2026, 9, 1, 12, min, 0)).toISOString();

test('flow-report: a full card gets every column filled', () => {
  const { rows, totals } = summarize([{
    id: 'a', title: 'Full card', status: 'done', deps: ['x'],
    firstQueuedAt: T(0), firstStartedAt: T(30), doneAt: T(90), prMergedAt: T(100),
    followUps: 2, sendBacks: 1,
  }]);
  assert.equal(rows[0].queuedWait, '30m');
  assert.equal(rows[0].doneToMerged, '10m');
  assert.equal(rows[0].deps, 'yes');
  assert.equal(rows[0].followUps, 2);
  assert.equal(rows[0].sendBacks, 1);
  assert.deepEqual(totals.have, { firstQueuedAt: 1, firstStartedAt: 1, doneAt: 1, followUps: 1, sendBacks: 1, deps: 1 });
});

test('flow-report: an old card with none of the new fields gets blanks, never a number', () => {
  const { rows, totals, line } = summarize([{
    id: 'old', title: 'Old card', status: 'done', deps: [],
    createdAt: T(0), startedAt: T(5), finishedAt: T(20), prMergedAt: T(30),
  }]);
  assert.equal(rows[0].queuedWait, '');
  assert.equal(rows[0].doneToMerged, '');
  assert.equal(rows[0].followUps, '');
  assert.equal(rows[0].sendBacks, '');
  assert.equal(rows[0].deps, 'no');
  assert.equal(totals.medianWaitMs, null);
  assert.equal(totals.medianMergeMs, null);
  assert.deepEqual(totals.have, { firstQueuedAt: 0, firstStartedAt: 0, doneAt: 0, followUps: 0, sendBacks: 0, deps: 0 });
  assert.match(line, /1 cards/);
  assert.match(line, /Median queued wait n\/a/);
});

test('flow-report: a card with no deps array shows ? for deps', () => {
  const { rows } = summarize([{ id: 'b', title: 'No deps field', status: 'backlog' }]);
  assert.equal(rows[0].deps, '?');
  assert.equal(rows[0].status, 'backlog');
});

test('flow-report: stamps from different laps (start before queue, merge before done) give no gap', () => {
  const { rows, totals } = summarize([{
    id: 'c', title: 'Went round again', status: 'done',
    firstQueuedAt: T(50), firstStartedAt: T(10), doneAt: T(60), prMergedAt: T(40),
  }]);
  assert.equal(rows[0].queuedWait, '');
  assert.equal(rows[0].doneToMerged, '');
  assert.equal(totals.waitCount, 0);
  assert.equal(totals.mergeCount, 0);
});

test('flow-report: unparsable timestamps are treated as missing', () => {
  const { rows } = summarize([{ id: 'd', title: 'Bad', status: 'done', firstQueuedAt: 'nope', firstStartedAt: T(1) }]);
  assert.equal(rows[0].queuedWait, '');
});

test('flow-report: medians cover only the cards that have the pair (odd and even counts)', () => {
  const cards = [
    { id: '1', title: '1', firstQueuedAt: T(0), firstStartedAt: T(10) },
    { id: '2', title: '2', firstQueuedAt: T(0), firstStartedAt: T(20) },
    { id: '3', title: '3', firstQueuedAt: T(0), firstStartedAt: T(60) },
    { id: '4', title: '4' },
  ];
  let { totals } = summarize(cards);
  assert.equal(totals.cards, 4);
  assert.equal(totals.waitCount, 3);
  assert.equal(totals.medianWaitMs, 20 * 60_000);

  ({ totals } = summarize([...cards, { id: '5', title: '5', firstQueuedAt: T(0), firstStartedAt: T(30) }]));
  assert.equal(totals.waitCount, 4);
  assert.equal(totals.medianWaitMs, 25 * 60_000);
});

test('flow-report: median done-to-merged and the totals line', () => {
  const { totals, line } = summarize([
    { id: '1', title: '1', doneAt: T(0), prMergedAt: T(0) },
    { id: '2', title: '2', doneAt: T(0), prMergedAt: T(120) },
    { id: '3', title: '3', doneAt: T(0), prMergedAt: T(30), sendBacks: 0, followUps: 0 },
  ]);
  assert.equal(totals.medianMergeMs, 30 * 60_000);
  assert.match(line, /3 cards/);
  assert.match(line, /doneAt 3/);
  assert.match(line, /followUps 1/);
  assert.match(line, /median done to merged 30m \(3 cards\)/);
});

test('flow-report: a zero count is shown as 0, an absent one as blank', () => {
  const { rows } = summarize([
    { id: '1', title: 'zero', followUps: 0, sendBacks: 0 },
    { id: '2', title: 'absent' },
  ]);
  assert.equal(rows[0].followUps, 0);
  assert.equal(rows[1].followUps, '');
});

test('flow-report: queued wait is first start minus first queue, not the latest lap (re-park, re-run)', () => {
  // Waited 3h, ran, was re-parked by a rate limit and relaunched 29m later;
  // a later re-run from Review is about a day on. queuedAt/startedAt are the late laps.
  const { rows } = summarize([{
    id: 'e', title: 'Re-parked', status: 'done',
    firstQueuedAt: T(0), firstStartedAt: T(180),
    queuedAt: T(200), startedAt: T(1700),
  }]);
  assert.equal(rows[0].queuedWait, '3h 0m');
});

test('flow-report: cards that only carry the old queuedAt/startedAt pair get a blank wait', () => {
  const { rows, totals } = summarize([{ id: 'f', title: 'Pre-fix', queuedAt: T(0), startedAt: T(30) }]);
  assert.equal(rows[0].queuedWait, '');
  assert.equal(totals.waitCount, 0);
});

test('flow-report: an error left on an approved or merged card does not make it "error"', () => {
  const { rows } = summarize([
    { id: 'g', title: 'Merged', status: 'done', error: 'old failure' },
    { id: 'h', title: 'Stuck in review', status: 'review', error: 'boom' },
    { id: 'i', title: 'Clean review', status: 'review' },
  ]);
  assert.equal(rows[0].status, 'done');
  assert.equal(rows[1].status, 'error');
  assert.equal(rows[2].status, 'review');
});

test('flow-report: an empty board does not throw', () => {
  const { rows, totals, groupLines } = summarize([]);
  assert.deepEqual(rows, []);
  assert.equal(totals.cards, 0);
  assert.deepEqual(groupLines, []);
});

const MIN = 60_000;
const ver = (name, version) => ({ name, version, sha256: 'x' });
const publisher = (id, name, version, mergedAt) => ({
  id, title: id, published: [ver(name, version)], prMergedAt: mergedAt,
});
const consumer = (startedAt, ...used) => ({
  id: 'c', title: 'consumer', firstStartedAt: startedAt,
  uses: used.map(({ name }) => ({ name, version: null })), contractsUsed: used,
});

test('flow-report: contracts column for use, publish, both, never launched and neither', () => {
  const { rows } = summarize([
    { id: '1', uses: [{ name: 'contract-compat', version: null }], contractsUsed: [ver('contract-compat', 1)] },
    { id: '2', publishes: [{ name: 'merge-gate', path: 'a.md' }], published: [ver('merge-gate', 1)] },
    { id: '3', contractsUsed: [ver('api', 2)], published: [ver('errors', 1)] },
    { id: '4', uses: [{ name: 'api', version: null }, { name: 'errors', version: 2 }] },
    { id: '5', publishes: [{ name: 'unwritten', path: 'b.md' }] },
  ]);
  assert.deepEqual(rows.map((r) => r.contracts), [
    'uses contract-compat@1',
    'pub merge-gate v1',
    'uses api@2; pub errors v1',
    'uses api; uses errors@2',
    '',
  ]);
});

test('flow-report: head start runs from first start to the publisher merge', () => {
  const { rows } = summarize([publisher('p', 'api', 1, T(16)), consumer(T(10), ver('api', 1))]);
  assert.equal(rows[1].headStartMs, 6 * MIN);
  assert.equal(rows[1].headStart, '6m');
  assert.equal(rows[0].headStart, '');
});

test('flow-report: head start is blank when there is no honest number', () => {
  const blank = (cards) => {
    const row = summarize(cards).rows.at(-1);
    assert.equal(row.headStartMs, null);
    assert.equal(row.headStart, '');
  };
  // unknown publisher: only another version of the name is in the data
  blank([publisher('p', 'api', 2, T(30)), consumer(T(10), ver('api', 1))]);
  // publisher never merged
  blank([publisher('p', 'api', 1, undefined), consumer(T(10), ver('api', 1))]);
  // started after the merge, and at the very moment of it
  blank([publisher('p', 'api', 1, T(5)), consumer(T(10), ver('api', 1))]);
  blank([publisher('p', 'api', 1, T(10)), consumer(T(10), ver('api', 1))]);
  // declared uses but never launched against anything
  blank([publisher('p', 'api', 1, T(30)), { id: 'c', firstStartedAt: T(10), uses: [{ name: 'api', version: 1 }] }]);
  // its own earlier publish
  blank([{ ...consumer(T(10), ver('api', 1)), published: [ver('api', 1)], prMergedAt: T(30) }]);
});

test('flow-report: with two contracts the smallest head start wins', () => {
  const used = [ver('a', 1), ver('b', 1)];
  const { rows } = summarize([
    publisher('pa', 'a', 1, T(40)), publisher('pb', 'b', 1, T(18)), consumer(T(10), ...used),
  ]);
  assert.equal(rows[2].headStartMs, 8 * MIN);
});

test('flow-report: one contract without a gap blanks the whole head start', () => {
  const used = [ver('a', 1), ver('b', 1)];
  for (const bMerged of [T(5), undefined]) {
    const { rows } = summarize([
      publisher('pa', 'a', 1, T(40)), publisher('pb', 'b', 1, bMerged), consumer(T(10), ...used),
    ]);
    assert.equal(rows[2].headStartMs, null);
  }
});

test('flow-report: each card lands in one group, uses beating deps', () => {
  const groupOf = (card) => {
    const { totals } = summarize([{ id: 'x', ...card }]);
    return Object.keys(totals.groups).filter((k) => totals.groups[k].cards);
  };
  assert.deepEqual(groupOf({ uses: [{ name: 'api', version: null }] }), ['uses']);
  assert.deepEqual(groupOf({ contractsUsed: [ver('api', 1)] }), ['uses']);
  assert.deepEqual(groupOf({ deps: ['y'], uses: [{ name: 'api', version: null }] }), ['uses']);
  assert.deepEqual(groupOf({ deps: ['y'], uses: [] }), ['after']);
  assert.deepEqual(groupOf({ deps: [], published: [ver('api', 1)] }), ['none']);
  assert.deepEqual(groupOf({}), ['none']);
});

test('flow-report: group numbers and printed lines', () => {
  const { totals, groupLines } = summarize([
    { ...publisher('p', 'api', 1, T(16)), firstQueuedAt: T(0), firstStartedAt: T(1), followUps: 3 },
    { ...consumer(T(10), ver('api', 1)), firstQueuedAt: T(3), followUps: 1, deps: ['z'] },
    { id: 'w', uses: [{ name: 'later', version: null }], sendBacks: 2 },
    { id: 'a1', deps: ['p'], firstQueuedAt: T(0), firstStartedAt: T(22), followUps: 0 },
    { id: 'n1', followUps: 2 },
  ]);
  assert.deepEqual(totals.groups, {
    uses: {
      cards: 2, medianWaitMs: 7 * MIN, waitCount: 1, medianHeadStartMs: 6 * MIN, headStartCount: 1,
      followUps: 1, followUpCards: 1, sendBacks: 2,
    },
    after: {
      cards: 1, medianWaitMs: 22 * MIN, waitCount: 1, medianHeadStartMs: null, headStartCount: 0,
      followUps: 0, followUpCards: 0, sendBacks: 0,
    },
    none: {
      cards: 2, medianWaitMs: MIN, waitCount: 1, medianHeadStartMs: null, headStartCount: 0,
      followUps: 5, followUpCards: 2, sendBacks: 0,
    },
  });
  assert.deepEqual(groupLines, [
    'Waited with uses: 2 cards. Median queued wait 7m (1 card); median head start 6m (1 card); follow-ups 1 on 1 card; send-backs 2.',
    'Waited with after: 1 card. Median queued wait 22m (1 card); follow-ups 0 on 0 cards; send-backs 0.',
    'No waiting: 2 cards. Median queued wait 1m (1 card); follow-ups 5 on 2 cards; send-backs 0.',
  ]);
});

test('flow-report: a group with no medians says n/a and empty groups print nothing', () => {
  const { groupLines } = summarize([{ id: 'u', uses: [{ name: 'api', version: null }] }]);
  assert.deepEqual(groupLines, [
    'Waited with uses: 1 card. Median queued wait n/a; median head start n/a; follow-ups 0 on 0 cards; send-backs 0.',
  ]);
});

test('flow-report: old columns, summary line and totals keys are unchanged', () => {
  const { rows, totals, line } = summarize([
    {
      id: 'a', title: 'Full card', status: 'done', deps: ['x'],
      firstQueuedAt: T(0), firstStartedAt: T(30), doneAt: T(90), prMergedAt: T(100),
      followUps: 2, sendBacks: 1,
    },
    { id: 'old', title: 'Old card', status: 'done', deps: [], prMergedAt: T(30) },
  ]);
  const added = ['contracts', 'headStart', 'headStartMs'];
  const old = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !added.includes(k))));
  assert.deepEqual(old, [
    {
      title: 'Full card', status: 'done', queuedWait: '30m', deps: 'yes', followUps: 2, sendBacks: 1,
      doneToMerged: '10m', waitMs: 30 * MIN, mergeMs: 10 * MIN,
    },
    {
      title: 'Old card', status: 'done', queuedWait: '', deps: 'no', followUps: '', sendBacks: '',
      doneToMerged: '', waitMs: null, mergeMs: null,
    },
  ]);
  const { groups, ...oldTotals } = totals;
  assert.deepEqual(oldTotals, {
    cards: 2,
    have: { firstQueuedAt: 1, firstStartedAt: 1, doneAt: 1, followUps: 1, sendBacks: 1, deps: 1 },
    medianWaitMs: 30 * MIN, waitCount: 1, medianMergeMs: 10 * MIN, mergeCount: 1,
  });
  assert.equal(line, '2 cards. With firstQueuedAt 1, firstStartedAt 1, doneAt 1, followUps 1, sendBacks 1, deps 1. ' +
    'Median queued wait 30m (1 cards); median done to merged 10m (1 cards).');
});
