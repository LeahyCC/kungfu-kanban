// Real-browser checks for exact model versions and the outdated-CLI notice.
// Boots the real server on its own port and data dir. Nothing is seeded Queued
// or Running, so no agent starts. /api/health is stubbed: the real answer
// depends on which Claude Code this machine has.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const id = (n) => `00000000-0000-4000-8000-0000000000e${n}`;
let child, url, dataDir, browser;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-models-'));
  const base = {
    prompt: 'seed', cwd: ROOT, effort: 'high', permissionMode: 'auto', skills: [], deps: [], priority: 0,
    createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify([
    { ...base, id: id(1), title: 'Ran on opus', status: 'review', model: 'opus', modelUsed: 'claude-opus-5-5' },
    { ...base, id: id(2), title: 'Pinned to an exact version', status: 'backlog', model: 'claude-opus-5-6', startedAt: null },
  ]));
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ prWatchMin: 0, manager: { enabled: false } }));
  const port = 20000 + Math.floor(Math.random() * 30000);
  url = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KFK_TEST: '1', KFK_DATA_DIR: dataDir },
  });
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(`${url}/api/tasks`)).ok) break; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  // The server saves its state on the way out. Deleting the folder before it
  // has exited fails with ENOTEMPTY on a slow runner.
  const exited = child.exitCode === null && !child.signalCode ? once(child, 'exit') : null;
  child.kill();
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function open(cliUpdate, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('**/api/health', (r) => r.fulfill({ json: {
    claude: { ok: true, out: '2.1.352 (Claude Code)' }, gh: { ok: true, out: '' }, cliUpdate,
  } }));
  await page.goto(url);
  await page.waitForSelector(`.card[data-id="${id(1)}"]`, { state: 'attached' });
  await page.waitForSelector('#updateClaudeBtn', { state: 'attached' });
  return page;
}
const shot = (page, name) => process.env.KFK_SHOTS && page.screenshot({ path: path.join(process.env.KFK_SHOTS, `${name}.png`) });

test('cards and the drawer name the exact model', async () => {
  const page = await open(null);
  assert.match(await page.locator(`.card[data-id="${id(1)}"] .card-spec`).innerText(), /OPUS 5\.5/);
  assert.match(await page.locator(`.card[data-id="${id(2)}"] .card-spec`).innerText(), /OPUS 5\.6/);
  await page.locator(`.card[data-id="${id(1)}"] .title`).click();
  await page.locator('#drawerMeta .badge', { hasText: 'ran on: opus 5.5' }).waitFor();
  const labels = await page.locator('#drawerMeta select').first().locator('option').allInnerTexts();
  assert.ok(labels.includes('opus (last ran 5.5)'), labels.join(' | '));
  await shot(page, 'drawer');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a pinned card keeps its model through the edit form', async () => {
  const page = await open(null);
  await page.locator(`.card[data-id="${id(2)}"] .title`).click();
  assert.equal(await page.locator('#drawerMeta select').first().inputValue(), 'claude-opus-5-6');
  await page.locator('#drawer button', { hasText: /^Edit$/ }).click();
  await page.locator('#taskForm button[type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector('#taskForm').checkVisibility());
  const saved = (await (await fetch(`${url}/api/tasks`)).json()).find((t) => t.id === id(2));
  assert.equal(saved.model, 'claude-opus-5-6');
  await page.close();
});

test('the update button names the missing models, and is quiet otherwise', async () => {
  const missing = { latest: '2.1.355', behind: true, newModels: ['claude-opus-5-6', 'claude-sonnet-5-6'] };
  for (const [name, viewport] of [['desktop', undefined], ['phone', { width: 390, height: 844 }]]) {
    const page = await open(missing, viewport);
    const btn = page.locator('#updateClaudeBtn');
    assert.equal(await btn.innerText(), '↑ get Opus 5.6, Sonnet 5.6');
    assert.ok(await btn.isVisible(), name);
    const box = await btn.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, `${name}: button runs off screen`);
    await shot(page, `notice-${name}`);
    await page.close();
  }
  const quiet = await open({ latest: '2.1.355', behind: true, newModels: [] });
  assert.equal(await quiet.locator('#updateClaudeBtn').innerText(), '↑ update');
  assert.equal(await quiet.locator('#updateClaudeBtn.warn').count(), 0);
  await quiet.close();
});
