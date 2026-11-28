/* Marketing-site guards. The site is static HTML that Vercel serves as-is, so
 * nothing else checks it.
 *
 * - /compare and /docs shipped for months with no <h1> at all: their top
 *   heading was an <h2>. Search engines read the <h1> as the page's subject,
 *   so every page must have exactly one.
 * - The www redirect used the source `/:path*`, which on Vercel matched every
 *   path except the home page. www.kungfu-kanban.com/ answered 200 with a
 *   second copy of the site while /docs and /compare redirected. The home
 *   page needs its own rule. */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');

const SITE_DIR = path.join(__dirname, '..', 'site');
const PAGES = fs.readdirSync(SITE_DIR).filter((f) => f.endsWith('.html'));

test('every site page has exactly one <h1>', () => {
  assert.ok(PAGES.length >= 3, `expected the site pages, found ${PAGES.join(', ')}`);
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(SITE_DIR, page), 'utf8');
    const count = (html.match(/<h1[\s>]/g) || []).length;
    assert.strictEqual(count, 1, `${page} has ${count} <h1> elements`);
  }
});

test('the www host redirects the home page as well as the other paths', () => {
  const { redirects } = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'vercel.json'), 'utf8'));
  const wwwSources = redirects
    .filter((r) => (r.has || []).some((h) => h.type === 'host' && h.value === 'www.kungfu-kanban.com'))
    .map((r) => r.source);
  assert.ok(wwwSources.includes('/'), `no www rule for the home page, only: ${wwwSources.join(', ')}`);
  assert.ok(wwwSources.includes('/:path*'), `no www rule for the other paths, only: ${wwwSources.join(', ')}`);
});

test('every local image and icon a page points at exists', () => {
  // The mascot swap renamed the hero image and added ?v= cache busters. A typo in
  // either would ship a broken image that no other check looks at.
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(SITE_DIR, page), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="(\/[^"#?]*\.(?:png|webp|ico|svg|jpg))(?:\?[^"]*)?"/g)].map((m) => m[1]);
    assert.ok(refs.length > 0, page + ' points at no images');
    for (const ref of refs) {
      assert.ok(fs.existsSync(path.join(SITE_DIR, ref)), page + ' points at ' + ref + ', which does not exist');
    }
  }
});

test('every page in the sitemap exists', () => {
  const xml = fs.readFileSync(path.join(SITE_DIR, 'sitemap.xml'), 'utf8');
  const locs = [...xml.matchAll(/<loc>https:\/\/kungfu-kanban\.com\/([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length > 0, 'sitemap lists no pages');
  for (const loc of locs) {
    const file = loc === '' ? 'index.html' : `${loc}.html`;
    assert.ok(PAGES.includes(file), `sitemap lists /${loc} but site/${file} does not exist`);
  }
});
