const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { installFakeDom } = require('./helpers/fake-dom.js');

const dom = installFakeDom();
let u;
before(async () => {
  u = await import('../public/js/util.js');
  dom.restoreTimers();
});

test('modelName reads the version out of every id shape the board has recorded', () => {
  const cases = {
    'claude-opus-5-5': 'opus 5.5',
    'claude-sonnet-5': 'sonnet 5',
    'claude-opus-5[1m]': 'opus 5',
    'claude-haiku-4-5-20251001': 'haiku 4.5',
    'claude-sonnet-4-20250514': 'sonnet 4', // a date is not a minor version
    'claude-3-5-haiku-20241022': 'claude-3-5-haiku-20241022', // unknown shape: raw, not guessed
    opus: 'opus',
    default: 'default',
  };
  for (const [id, want] of Object.entries(cases)) assert.equal(u.modelName(id), want, id);
});

test('a card shows the version that did the work, even if its model was changed after', () => {
  const t = { model: 'claude-sonnet-5-6', modelUsed: 'claude-sonnet-5-5' };
  assert.equal(u.cardModel({ ...t, status: 'review' }), 'sonnet 5.5');
  assert.equal(u.cardModel({ ...t, status: 'queued' }), 'sonnet 5.6'); // next run, not the last one
  assert.equal(u.cardModel({ model: 'opus', status: 'running' }), 'opus'); // not started reporting yet
});

test('lastRanAs takes the newest run by that name and skips fallbacks and pins', () => {
  const tasks = [
    { model: 'opus', modelUsed: 'claude-opus-5-5', startedAt: '2026-12-20T00:00:00Z' },
    { model: 'opus', modelUsed: 'claude-opus-5-6', startedAt: '2026-12-22T00:00:00Z' },
    { model: 'opus', modelUsed: 'claude-sonnet-5-6', startedAt: '2026-12-23T00:00:00Z' },
    { model: 'claude-opus-5', modelUsed: 'claude-opus-5', startedAt: '2026-12-24T00:00:00Z' },
  ];
  assert.equal(u.lastRanAs('opus', tasks), 'claude-opus-5-6');
  assert.equal(u.lastRanAs('haiku', tasks), null);
});
