// Preloaded (node -r) into a test server: stands in for the claude CLI so a
// card can "run" with no login and no tokens spent. The fake child runs until
// it is killed, then takes FAKE_CLAUDE_EXIT_MS to exit, like a real agent
// shutting down and having its worktree reaped. Every other command spawns as
// normal (git, gh).
const cp = require('child_process');
const { EventEmitter } = require('events');

const realSpawn = cp.spawn;
const exitMs = Number(process.env.FAKE_CLAUDE_EXIT_MS || 1500);

cp.spawn = (cmd, args, opts) => {
  if (cmd !== 'claude') return realSpawn(cmd, args, opts);
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { on() {}, end() {} };
  child.pid = 424242;
  child.unref = () => {};
  let killed = false;
  child.kill = () => {
    if (killed) return;
    killed = true;
    setTimeout(() => child.emit('close', 143), exitMs);
  };
  return child;
};
