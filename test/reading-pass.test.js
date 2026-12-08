/* The 1.36.0 reading pass: an audit on 2026-12-07 walked five everyday tasks on
   a desktop and a phone and found sixteen places where the board hid, cut off
   or mislabelled what a person needed. The layout half is proven in a real
   browser by e2e/mobile-layout.spec.js; this file pins the logic and the
   wording, which do not need one. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pub = path.join(__dirname, '..', 'public');
const read = (rel) => fs.readFileSync(path.join(pub, rel), 'utf8');
const html = read('index.html');
const css = read('console.css');

let errGroupKey, groupErrors;
before(async () => {
  ({ errGroupKey, groupErrors } = await import('../public/js/errgroup.js'));
});

// --- error tracker: one problem on six cards is one row ----------------------

const tooLong = (id) => ({
  id, kind: 'cleanup',
  text: `PR cleanup failed: git worktree remove failed: error: failed to delete 'E:/Git/app/.claude/worktrees/kanban-${id}': Filename too long`,
});

test('the same failure on different cards folds into one group', () => {
  const groups = groupErrors([tooLong('d08dcf7e'), tooLong('91e5a97b'), tooLong('d5453aa7')]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 3);
});

test('different kinds and different failures stay apart, in first-seen order', () => {
  const groups = groupErrors([
    tooLong('d08dcf7e'),
    { id: 'a', kind: 'ci-failing', text: '1 failing check(s): CircleCI Pipeline' },
    tooLong('91e5a97b'),
    { id: 'b', kind: 'cleanup', text: 'PR cleanup failed: git push origin --delete failed' },
    { id: 'c', kind: 'ci-failing', text: '3 failing check(s): CircleCI Pipeline' },
  ]);
  assert.deepEqual(groups.map((g) => g.map((e) => e.id)), [['d08dcf7e', '91e5a97b'], ['a', 'c'], ['b']]);
});

test('errGroupKey survives an entry with no text', () => {
  assert.equal(errGroupKey({ kind: 'x' }), 'x|');
  assert.deepEqual(groupErrors(null), []);
});

// --- wording: the board does not assume a Mac --------------------------------

test('no "this Mac" anywhere in the page or its scripts', () => {
  assert.doesNotMatch(html, /this Mac/);
  for (const f of fs.readdirSync(path.join(pub, 'js'))) {
    const code = read(`js/${f}`).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    assert.doesNotMatch(code, /this Mac/, `js/${f}`);
  }
});

test('key hints are rewritten off a Mac, and the terminal has a key there', () => {
  const util = read('js/util.js');
  assert.match(util, /export function keyLabel/);
  assert.match(util, /replace\(\/⌘J\/g, 'Ctrl\+`'\)/);
  const app = read('app.js');
  assert.match(app, /e\.ctrlKey && !e\.metaKey && !e\.altKey && e\.key === '`'/, 'Ctrl+` toggles the terminal');
});

// --- the Sensei rail ---------------------------------------------------------

test('the rail never opens by itself on a phone', () => {
  // before first paint: a saved "open" is ignored at phone width
  assert.match(html, /var phone = matchMedia\('\(max-width: 700px\)'\)\.matches;\s*if \(!phone && \(rail === '1'/);
  const mgr = read('js/manager.js');
  assert.match(mgr, /if \(typing \|\| phoneWidth\(\)\) announce\(/, 'a new blocked card announces, it does not open the rail');
});

test('the need-you chip opens the list and never closes it', () => {
  const mgr = read('js/manager.js');
  const from = mgr.indexOf("$('#attnChip').addEventListener('click'");
  const handler = mgr.slice(from, mgr.indexOf('\n});', from));
  assert.match(handler, /setRail\(true\)/);
  assert.doesNotMatch(handler, /toggleRail/);
});

test('the rail says "off" when the Sensei is off', () => {
  assert.match(read('js/manager.js'), /c\.enabled \? `watching · .*` : 'off'/);
});

// --- a blocked card ----------------------------------------------------------

test('a blocked card offers the safe way on before bypass', () => {
  const drawer = read('js/drawer.js');
  assert.match(html, /id="drawerNotice"/);
  const notice = drawer.slice(drawer.indexOf('function renderDrawerNotice'), drawer.indexOf('const REPORT_MIN_ROWS'));
  assert.ok(notice.indexOf('Continue without it') < notice.indexOf('Bypass & re-run'), 'Continue comes first');
  assert.match(notice, /go\.className = 'primary'/);
  assert.match(notice, /bypass\.className = 'ghost danger-quiet'/);
  // same permission mode, same session: the follow-up route, not a re-run
  assert.match(drawer, /export async function continueWithout[\s\S]{0,200}\/followup/);
});

test('the card tile says what happened, not 80 characters of shell', () => {
  assert.match(read('js/board.js'), /blocked \? 'Stopped: a command was refused'/);
});

// --- the review drawer -------------------------------------------------------

test('Run is the main button only before a card has run', () => {
  const drawer = read('js/drawer.js');
  assert.match(drawer, /const main = t\.status !== 'review' \? 'run'/);
  assert.match(drawer, /canMerge && !blocking\.length && !failing \? 'merge'/, 'a green PR makes Merge the main button');
  assert.match(drawer, /confirmLabel: failing \? '⇉ Merge anyway' : '⇉ Merge', danger: !!failing/, 'red checks are named before a merge');
});

test('the agent\'s report sits above the log', () => {
  assert.ok(html.indexOf('id="drawerReport"') > 0);
  assert.ok(html.indexOf('id="drawerReport"') < html.indexOf('id="transcript"'));
  assert.match(html, /id="transcript"[^>]*tabindex="0"/, 'the log can be scrolled from the keyboard');
});

// --- the new-card form -------------------------------------------------------

test('the form warns about acceptEdits on a worktree card and offers auto', () => {
  const cmp = read('js/composer.js');
  assert.match(cmp, /const risky = \$\('#cmpWorktree'\)\.checked && \$\('#cmpPerm'\)\.value === 'acceptEdits'/);
  assert.match(cmp, /id="cmpUseAuto"/);
  // the main button is last in the row, after Cancel and Add to backlog
  const actions = cmp.slice(cmp.indexOf('<div class="cmp-actions">'), cmp.indexOf('</div>', cmp.indexOf('<div class="cmp-actions">')));
  assert.ok(actions.indexOf('cmpCancel') < actions.indexOf('cmpQueue') && actions.indexOf('cmpQueue') < actions.indexOf('cmpCreate'));
});

// --- styles that carry a measured reason -------------------------------------

test('contrast fixes stay in place', () => {
  assert.match(css, /\.idle-slot \{ color: var\(--ink-400\); \}/);
  assert.match(css, /\.card\.done-card \.title \{ opacity: 1; \}/);
  assert.match(css, /\.card-prio \{ color: var\(--accent-ink\); \}/);
  assert.match(css, /\.filter-wrap:focus-within \{ outline: 2px solid var\(--accent\)/);
});

test('a filter that matches nothing says so', () => {
  assert.match(html, /id="filterNone"[\s\S]{0,200}id="filterClear"/);
  assert.match(read('js/board.js'), /No cards match “\$\{filterText\}”\./);
});
