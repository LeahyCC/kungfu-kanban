const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const cli = require('../lib/cliupdate');

// Line shapes copied from the real changelog, 2026-12-22.
const LOG = `# Changelog

## 2.1.355

- Bug fixes and reliability improvements

## 2.1.354

- Added Claude Opus 5.6 (\`claude-opus-5-6\`), now the default Opus model on most plans
- Added Claude Sonnet 5.6 (\`claude-sonnet-5-6\`), now the default Sonnet model on most plans
- Changed Opus 5.5 picks to move to 5.6. To go back, use \`/model claude-opus-5-5\`
- Fixed requests failing when a gateway lists \`claude-haiku-5-5\`

## 2.1.353

- Fixed a crash
`;

beforeEach(() => cli._reset());

test('an old CLI is told which models it is missing (the 2.1.352 case)', () => {
  assert.deepEqual(cli.compare('2.1.352 (Claude Code)', cli.parse(LOG)), {
    latest: '2.1.355', behind: true, newModels: ['claude-opus-5-6', 'claude-sonnet-5-6'],
  });
});

test('behind with no new model is not a model warning', () => {
  assert.deepEqual(cli.compare('2.1.354', cli.parse(LOG)), { latest: '2.1.355', behind: true, newModels: [] });
});

test('up to date, or unknown on either side', () => {
  assert.equal(cli.compare('2.1.355', cli.parse(LOG)).behind, false);
  assert.equal(cli.compare('', cli.parse(LOG)), null);
  assert.equal(cli.compare('2.1.352', cli.parse('<html>not a changelog</html>')), null);
});

test('one fetch serves later checks, and the warning clears once the CLI updates', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; return { ok: true, text: async () => LOG }; };
  assert.equal((await cli.check('2.1.352', fetchFn)).newModels.length, 2);
  assert.equal((await cli.check('2.1.355', fetchFn)).newModels.length, 0);
  assert.equal(calls, 1);
});

test('offline says nothing and does not throw', async () => {
  assert.equal(await cli.check('2.1.352', async () => { throw new Error('offline'); }), null);
});
