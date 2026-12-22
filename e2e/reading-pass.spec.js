// Real-browser checks for the 1.36.0 reading pass. Each test is one finding
// from the 2026-12-07 audit, measured the way the audit measured it, so the
// number that was wrong then fails here if it comes back.
//
// Boots the real server.js on its own port and data dir (never this checkout's
// data/). No card is seeded Queued or Running, so nothing here starts an agent.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
// Card ids are shaped like the real ones: the log route answers 404 to anything else.
const BLOCKED_CMD = 'Bash powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8123 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess }"';

function seed(dataDir) {
  const now = new Date().toISOString();
  const base = {
    prompt: 'seed card for the reading pass', cwd: ROOT, model: 'sonnet', effort: 'default', permissionMode: 'auto',
    skills: [], skillsAuto: false, agent: null, worktree: true, openPr: true, prBaseBranch: null, priority: 0,
    acceptanceCriteria: '', group: null, deps: [], schedule: null, issueNumber: null, createdAt: now, createdBy: 'test',
    retries: 0, sessionId: null, error: null, resultText: null, stats: null,
  };
  const tasks = [
    { ...base, id: '00000000-0000-4000-8000-0000000000b1', title: 'A backlog card', status: 'backlog' },
    {
      ...base, id: '00000000-0000-4000-8000-0000000000b2', title: 'Export approved items to the corpus folder', status: 'review', sessionId: 'rp-session',
      permissionBlocked: [BLOCKED_CMD], error: `Blocked on permission: the agent tried to run ${BLOCKED_CMD}, and this card's permission mode (auto) refuses it.`,
    },
    {
      ...base, id: '00000000-0000-4000-8000-0000000000b3', title: 'Clean up after a merge made with the merge button', status: 'review',
      prUrl: 'https://github.com/example/repo/pull/189', resultText: 'Merging from the board now cleans up the same way a merge on GitHub does.\n\n- 12 tests added\n- docs updated',
      prChecks: { base: 'main', passing: 3, failing: 0, pending: 0, failed: [], wrongBase: false, conflicting: false, noCi: false },
    },
    ...[1, 2, 3].map((i) => ({ ...base, id: `00000000-0000-4000-8000-0000000000d${i}`, status: 'done', title: `Add the contract compatibility checker and LF normalisation, part ${i}` })),
  ];
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify(tasks, null, 2));
  // A log long enough to bury the report: the agent's last word, then PR noise.
  fs.mkdirSync(path.join(dataDir, 'transcripts'), { recursive: true });
  const rows = [
    { kind: 'init', text: 'session rp · model sonnet' },
    { kind: 'tool', text: 'Bash npm test' },
    { kind: 'assistant', text: 'Merging from the board now cleans up the same way a merge on GitHub does.' },
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ kind: 'pr', text: `PR cleanup: killed process ${3000 + i} (node.exe) running in the worktree` })),
  ].map((r) => JSON.stringify({ ...r, ts: now }));
  fs.writeFileSync(path.join(dataDir, 'transcripts', '00000000-0000-4000-8000-0000000000b3.jsonl'), `${rows.join('\n')}\n`);
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ prWatchMin: 0, cleanupOnMerge: false, manager: { enabled: false } }));
}

async function boot(dataDir) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 30000);
    const url = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KFK_TEST: '1', KFK_DATA_DIR: dataDir },
      stdio: 'ignore',
    });
    for (let i = 0; i < 40 && child.exitCode === null; i++) {
      try {
        if ((await fetch(`${url}/api/tasks`)).ok) return { child, url };
      } catch { /* not listening yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    child.kill();
  }
  throw new Error('could not boot the test server');
}

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const DESKTOP = { viewport: { width: 1440, height: 900 } };

describe('reading pass (real browser)', () => {
  let child, url, dataDir, browser;

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfk-reading-'));
    seed(dataDir);
    ({ child, url } = await boot(dataDir));
    browser = await chromium.launch();
  });
  after(async () => {
    await browser.close();
    // The server saves its state on the way out. Deleting the folder before it
    // has exited fails with ENOTEMPTY on a slow runner.
    const exited = child.exitCode === null && !child.signalCode ? once(child, 'exit') : null;
    child.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  async function open(profile) {
    const context = await browser.newContext(profile);
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector('#board .column:not(.skel)');
    await page.waitForSelector('#attnChip:not(.hidden)'); // the blocked card has registered
    return { context, page };
  }
  const openCard = async (page, title, phone) => {
    const card = page.locator('#board .card', { hasText: title }).first();
    if (phone) {
      await page.locator('#phoneCols button[data-col="review"]').click();
      await card.locator('.phone-acts button[data-act="open"]').click();
    } else await card.click();
    await page.waitForSelector('#drawer:not(.hidden)');
  };

  // Finding 1: a full-screen Sensei panel covered the board, 0 cards visible.
  test('phone: a blocked card does not cover the board on load', async () => {
    const { context, page } = await open(PHONE);
    try {
      const covered = await page.evaluate(() => {
        const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        return !!(el && el.closest('#senseiRail'));
      });
      assert.equal(covered, false, 'the middle of the screen is the board, not the Sensei panel');
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('kk-rail-on')), false);
    } finally { await context.close(); }
  });

  // Finding 2 and 7: the chip opens the list, and the safe choice comes first.
  test('phone: the need-you chip opens the list, Continue before Bypass', async () => {
    const { context, page } = await open(PHONE);
    try {
      await page.locator('#attnChip').click();
      await page.waitForFunction(() => document.documentElement.classList.contains('kk-rail-on'));
      assert.deepEqual(await page.locator('#railList button').allInnerTexts(), ['Open card', 'Continue without it', '⚡ Bypass & re-run']);
      await page.locator('#railList button', { hasText: 'Open card' }).click();
      await page.waitForSelector('#drawer:not(.hidden)');
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('kk-rail-on')), false, 'opening the card leaves the list');
    } finally { await context.close(); }
  });

  // Finding 5: Create & run was cut off below the form's bottom edge.
  test('phone: Create & run is whole and tappable in the new-card form', async () => {
    const { context, page } = await open(PHONE);
    try {
      await page.locator('#newCardsBtn').click();
      await page.waitForSelector('#composerBackdrop:not(.hidden)');
      const r = await page.evaluate(() => {
        const b = document.querySelector('#cmpCreate').getBoundingClientRect();
        const m = document.querySelector('#composerBackdrop .modal').getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return { inside: b.top >= m.top && b.bottom <= m.bottom + 0.5, hit: hit && hit.id, height: b.height };
      });
      assert.equal(r.inside, true, 'the button sits inside the form');
      assert.equal(r.hit, 'cmpCreate', 'nothing covers it');
      assert.ok(r.height >= 44, `tall enough for a thumb (${r.height}px)`);
    } finally { await context.close(); }
  });

  // Finding 14: drawer buttons were 32px tall.
  test('phone: every drawer button is at least 44px tall', async () => {
    const { context, page } = await open(PHONE);
    try {
      await openCard(page, 'Export approved items', true);
      const short = await page.evaluate(() => [...document.querySelectorAll('#drawerActions > button, #drawerNotice button')]
        .map((b) => ({ label: b.innerText.trim(), h: Math.round(b.getBoundingClientRect().height) })).filter((b) => b.h < 44));
      assert.deepEqual(short, []);
    } finally { await context.close(); }
  });

  // Finding 4: Done titles were 38px wide, "Add…".
  test('desktop: a Done title has room to be read', async () => {
    const { context, page } = await open(DESKTOP);
    try {
      const widths = await page.evaluate(() => [...document.querySelectorAll('#board .column[data-status="done"] .card .title')].map((t) => Math.round(t.getBoundingClientRect().width)));
      assert.equal(widths.length, 3);
      for (const w of widths) assert.ok(w >= 100, `title is ${w}px wide`);
    } finally { await context.close(); }
  });

  // Finding 7: on a wide screen the first click on the chip hid the panel.
  test('desktop: the need-you chip never hides the panel it points at', async () => {
    const { context, page } = await open(DESKTOP);
    try {
      for (let i = 0; i < 3; i++) {
        await page.locator('#attnChip').click();
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains('kk-rail-on')), true, `click ${i + 1}`);
      }
      assert.equal((await page.locator('#railWatch').innerText()).trim(), 'off', 'the Sensei is off and says so');
    } finally { await context.close(); }
  });

  // Finding 2: the reason was buried and Bypass was the one button on offer.
  test('desktop: a blocked card says why in plain words and leads with the safe choice', async () => {
    const { context, page } = await open(DESKTOP);
    try {
      await openCard(page, 'Export approved items');
      const r = await page.evaluate(() => {
        const n = document.querySelector('#drawerNotice');
        return {
          shown: !n.classList.contains('hidden'),
          head: n.querySelector('.notice-head').innerText,
          primary: [...n.querySelectorAll('button.primary')].map((b) => b.innerText.trim()),
          bypassClass: [...n.querySelectorAll('button')].find((b) => /Bypass/.test(b.innerText)).className,
          otherPrimary: [...document.querySelectorAll('#drawerActions > button.primary')].map((b) => b.innerText.trim()),
          aboveMeta: n.getBoundingClientRect().top < document.querySelector('#drawerMeta').getBoundingClientRect().top,
        };
      });
      assert.equal(r.shown, true);
      assert.equal(r.head, 'Stopped: a command was refused');
      assert.deepEqual(r.primary, ['Continue without it']);
      assert.doesNotMatch(r.bypassClass, /primary|(^| )danger( |$)/);
      assert.deepEqual(r.otherPrimary, [], 'one main button, and it is in the notice');
      assert.equal(r.aboveMeta, true, 'the reason is the first thing in the drawer');
      assert.equal((await page.locator('#board .card', { hasText: 'Export approved items' }).locator('.failword').innerText()).trim(), 'Stopped: a command was refused');
    } finally { await context.close(); }
  });

  // Finding 3: Run was the main button on a reviewed card, and the report was buried.
  test('desktop: a reviewed card with a green PR leads with Merge and shows the report first', async () => {
    const { context, page } = await open(DESKTOP);
    try {
      await openCard(page, 'Clean up after a merge');
      await page.waitForSelector('#drawerReport:not(.hidden)');
      const r = await page.evaluate(() => ({
        primary: [...document.querySelectorAll('#drawerActions > button.primary')].map((b) => b.innerText.trim()),
        run: [...document.querySelectorAll('#drawerActions > button')].find((b) => /Run/.test(b.innerText)).className,
        reportAboveLog: document.querySelector('#drawerReport').getBoundingClientRect().top < document.querySelector('#transcript').getBoundingClientRect().top,
        report: document.querySelector('#drawerReportBody').innerText,
      }));
      assert.deepEqual(r.primary, ['⇉ Merge PR']);
      assert.doesNotMatch(r.run, /primary/);
      assert.equal(r.reportAboveLog, true);
      assert.match(r.report, /cleans up the same way/);
    } finally { await context.close(); }
  });

  // Found while fixing the rest: a Worktree folder set through the API was
  // wiped the next time Settings was saved from a page that had loaded before
  // the change. The form filled from the page's old copy and Save sent it back.
  test('desktop: Settings opens with what the server holds, so Save cannot undo a change made elsewhere', async () => {
    const { context, page } = await open(DESKTOP);
    const folder = path.join(os.tmpdir(), 'kfk-reading-worktrees');
    try {
      const put = await fetch(`${url}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ worktreeRoot: folder }) });
      assert.equal(put.status, 200);
      await page.locator('#settingsBtn').click();
      await page.waitForSelector('#settingsBackdrop:not(.hidden)');
      assert.equal(await page.locator('[name="worktreeRoot"]').inputValue(), path.normalize(folder), 'the form shows the value set after the page loaded');
      await page.locator('#settingsForm button[type="submit"]').click();
      await page.waitForSelector('#settingsBackdrop.hidden', { state: 'attached' });
      const after = await (await fetch(`${url}/api/config`)).json();
      assert.equal(after.settings.worktreeRoot, path.normalize(folder), 'Save kept it');
    } finally {
      await fetch(`${url}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ worktreeRoot: '' }) });
      await context.close();
    }
  });

  // Finding 15: a filter with no match left five columns of dashes.
  test('desktop: a filter that matches nothing says so and can be cleared', async () => {
    const { context, page } = await open(DESKTOP);
    try {
      await page.locator('#filterInput').fill('zzzz-no-such-card');
      await page.waitForSelector('#filterNone:not(.hidden)');
      assert.match(await page.locator('#filterNoneText').innerText(), /No cards match “zzzz-no-such-card”/);
      await page.locator('#filterClear').click();
      await page.waitForSelector('#filterNone.hidden', { state: 'attached' });
      assert.equal(await page.locator('#board .card').count(), 6);
    } finally { await context.close(); }
  });
});
