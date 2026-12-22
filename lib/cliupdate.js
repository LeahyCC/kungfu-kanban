// Is the installed Claude Code too old for a model that is already out?
//
// Cards ask for "opus" and the CLI decides which opus that is, so an old CLI
// keeps every card on the previous model and says nothing. On 2026-12-22 a
// 2.1.352 install ran cards on Opus 5.5 while 5.6 needed 2.1.354.
//
// Claude Code ships almost daily, so "an update exists" is not worth a warning.
// Its changelog says which release added a model, and that is.
const { newer } = require('./version');

const CHANGELOG = 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md';
// Newest releases come first. The file is 1.7 MB and the top 256 KB covers weeks
// of releases, so take that. A CLI older than the window still sees every
// model added inside the window.
const HEAD_BYTES = 256 * 1024;
const FRESH_MS = 60 * 60_000;
const RETRY_MS = 10 * 60_000; // after a failed fetch: offline, or GitHub is down
const TIMEOUT_MS = 5_000;

// [{version, models: [id]}], newest first. Only "Added Claude ..." lines count:
// fixes and gateway notes name model ids too, old ones included.
function parse(text) {
  const releases = [];
  for (const line of String(text || '').split('\n')) {
    const head = /^## (\d+\.\d+\.\d+)\s*$/.exec(line);
    if (head) {
      releases.push({ version: head[1], models: [] });
      continue;
    }
    if (!releases.length || !/^- Added Claude /.test(line)) continue;
    const id = /`(claude-(?:fable|opus|sonnet|haiku)-[\d-]+)`/.exec(line);
    if (id) releases[releases.length - 1].models.push(id[1]);
  }
  return releases;
}

// installed: whatever `claude --version` printed, "2.1.352 (Claude Code)".
// Null when either side is unknown, which the UI treats as nothing to say.
function compare(installed, releases) {
  const have = (/\d+\.\d+\.\d+/.exec(installed || '') || [])[0];
  if (!have || !releases || !releases.length) return null;
  const ahead = releases.filter((r) => newer(r.version, have));
  return {
    latest: releases[0].version,
    behind: ahead.length > 0,
    newModels: [...new Set(ahead.flatMap((r) => r.models))],
  };
}

let cache = { until: 0, releases: null };

async function check(installed, fetchFn = fetch) {
  if (Date.now() >= cache.until) {
    try {
      const res = await fetchFn(CHANGELOG, {
        headers: { Range: `bytes=0-${HEAD_BYTES - 1}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cache = { until: Date.now() + FRESH_MS, releases: parse(await res.text()) };
    } catch {
      cache = { until: Date.now() + RETRY_MS, releases: cache.releases }; // keep the last good copy
    }
  }
  // Compared on every call, so the warning clears as soon as the CLI updates.
  return compare(installed, cache.releases);
}

module.exports = { check, parse, compare, _reset: () => { cache = { until: 0, releases: null }; } };
