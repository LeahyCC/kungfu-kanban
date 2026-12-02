// worktreeRoot was API-only, and empty (the default) puts worktrees inside each
// repo at <repo>/.claude/worktrees. Nobody saw that until worktrees turned up
// in a repo. Settings now shows the field, and the form must load and save it,
// or opening Settings and pressing Save would wipe a root set over the API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const modals = fs.readFileSync(path.join(PUBLIC, 'js', 'modals.js'), 'utf8');

test('Settings has a Worktree folder field that says where worktrees go when empty', () => {
  const form = html.slice(html.indexOf('<form id="settingsForm">'), html.indexOf('</form>', html.indexOf('<form id="settingsForm">')));
  assert.match(form, /<input name="worktreeRoot"/);
  assert.match(form, /&lt;repo&gt;\/\.claude\/worktrees/);
});

test('the settings form loads, snapshots and saves worktreeRoot', () => {
  assert.match(modals, /f\.worktreeRoot\.value = state\.config\.settings\.worktreeRoot \|\| ''/);
  assert.match(modals, /worktreeRoot: f\.worktreeRoot\.value/);
  const snap = modals.slice(modals.indexOf('function settingsFormSnapshot'), modals.indexOf('export function applyTerminalSetting'));
  assert.match(snap, /f\.worktreeRoot\.value/);
});

test('the permissions hint names auto for coding cards and says what acceptEdits blocks', () => {
  assert.match(html, /acceptEdits \(the built-in default\) edits files but blocks shell commands/);
  assert.match(html, /<b>auto<\/b>[^<]*usual pick for coding cards/);
});
