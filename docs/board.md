# The board

Columns: **Backlog → Queued → Running → Review → Done**

- **＋ New card** (or drag an existing card to **Queued**, or ▶ Run in the card
  drawer) launches it.
- **parallel** (toolbar, 1–8, default 2) caps concurrent sessions so you don't burn
  subscription rate limits; extra launches wait in Queued and start automatically as
  slots free up.
- Click any card for the **drawer**: live transcript, token/turn stats, and a
  `claude -r <session-id>` command to resume that session in your terminal.
- Finished runs land in **Review** (with a vermillion error stripe if they failed).
  **✓ Done** ships them — hanko seal included.
- If the server restarts mid-run, orphaned "running" cards are recovered into Review.
- **⚙ Settings** (toolbar): default working directory, repos directory, ntfy
  topic, macOS notification toggle, and Done-column archiving (see below).
- **☀ / ☾** toggles the day/night dojo. Until you pick one, the board follows
  your OS setting.
- The toolbar shows live **system status**: green dots when the `claude` CLI and
  `gh` auth are healthy, red with a plain-English warning when they're not.
- **Which model is this?** Cards show the exact version once they start
  (`OPUS 5.6`), and the drawer's **ran on** chip has the full id. `opus` means
  whatever the installed Claude Code says it means, so new models arrive by
  updating Claude Code. When one is out and your install is too old for it, the
  update button turns amber and names it. The board learns this from Claude
  Code's public changelog on GitHub, about once an hour, and sends nothing
  about you or your cards.
- The **⛽ usage chip** shows output tokens burned in the rolling 5-hour limit
  window across ALL Claude Code activity on the machine (board + terminal),
  computed from the local session logs. Set a budget in ⚙ Settings to turn it
  into a % meter (amber ≥70%, red ≥90%); the full in/out/cache/per-model
  breakdown lives in ⚙ Settings.
- The drawer shows **The work** — the card's prompt, editable in place — and
  running cards report live output tokens and **session context usage**
  (`context N% full` in the drawer).
- Cards with a PR get **⇉ Merge PR / Close PR** buttons in the drawer — merging
  happens via `gh` and stamps the card Done on the spot. If checks are failing,
  the confirm names them and the button reads **Merge anyway**.
- The drawer has one main button, and it is the next step for the card:
  **▶ Run** before a card has run, **⇉ Merge PR** on a reviewed card whose checks
  are green, **✓ Done** on a reviewed card with no PR. On a finished card Run is
  **↻ Run again**, because it clears the result.
- A finished card shows **The report**, the agent's closing message, above the
  log. The log itself ends with the PR and cleanup lines that came after it.
- A card that stopped on a refused command says so at the top of the drawer,
  with the command. **Continue without it** resumes the same session and tells
  the agent to finish without that command, with the permission mode unchanged.
  **⚡ Bypass & re-run** is still there, second. The **◆ need you** chip and the
  Sensei rail list the same card with the same choices.
- A filter that matches nothing says so and offers **Clear filter**.

## Built-in terminal (⌘J, or Ctrl+` off a Mac)

**▸\_ Terminal** in the toolbar (or ⌘J on a Mac, Ctrl+` on Windows and Linux, or `t`
in the command palette) opens a real
shell at the bottom of the board — your `$SHELL` started as a login+interactive
shell, so `~/.zshrc` and `~/.zprofile` load exactly as they do in your own terminal:
prompt, aliases, plugins, colours. It is a genuine pty, so job control and
full-screen TUIs (vim, lazygit, `claude -r <session-id>`) work, and resizing the
panel resizes the shell.

**Each card has its own terminal too.** ▸\_ Terminal in a card's drawer opens a shell
in _that card's_ working tree — the git worktree the agent ran in when the card used
one, not the parent repo — so `git diff`, the tests, and `claude -r <session-id>` all
land where the work happened. The tree's path shows in the panel bar. One shell per
card: reopening the card reattaches to it, ⏻ kill ends it and gives you a fresh one.

Sessions belong to the **server**, not the tab. Close the panel, reload the board,
or pick it up on your phone over Tailscale — `npm test` keeps running and the panel
reattaches with its scrollback. The panel bar holds one tab per shell (＋ for a new
one), **⏻ kill** ends the current shell for good, and **✕** just hides the panel.
Up to 8 sessions; a shell with nobody attached is reaped after 30 idle minutes.

No native module is involved: the pty comes from Python's standard library
(`lib/ptyhost.py`, spawned by `lib/pty.js`), so installing the board is still
`git pull && npm i`. It needs `python3` — stock on macOS with the Xcode command
line tools.

⚠ It is a shell on your computer behind the same token as the rest of the board. That is
not a new trust boundary (anyone with the token can already run a card at
`bypassPermissions`), but it is a much more direct one — turn it off in
**⚙ Settings → System → built-in terminal** if you'd rather not have it. Turning it
off also kills any sessions already open.

## Archiving old Done cards

The Done column would otherwise grow forever, so a daily sweep moves cards out
once they've sat in Done longer than `settings.archiveDays` (default 7,
measured from `finishedAt`, falling back to `createdAt`). Archived cards are:

- appended as full JSON to `data/archive.jsonl` (one line per card), and
- removed from `data/tasks.json`, with their `data/transcripts/<id>.jsonl` file deleted.

The sweep runs once at server startup and every 24h after that. Set
**Archive "done" cards after (days)** to `0` in ⚙ Settings to turn it off;
archived history in `data/archive.jsonl` is never deleted automatically.

## Follow-up prompts

Open any card that has run and type in the **follow-up box** under the transcript
("fix the bug where…", "also add…"). The run **resumes the same CLI session**
(`claude -r`), so the agent keeps its full context — and for worktree cards it
re-enters the original worktree, so a follow-up push updates the existing PR.
Follow-ups respect the parallel cap and queue like any run; the follow-up text is
appended to the card's prompt so Sensei reviews and retries see it.

A follow-up sent **while the card is running** (the button reads **⏳ Queue**, or
`POST /api/tasks/<id>/followup` returns `{ queued: true, afterRun: true }`) waits
on the card, listed above the box and shown as a `✉ N queued` badge. When the run
ends, finished, failed or stopped, everything queued goes to the same session as
one follow-up, oldest first, after the PR flow. **clear** (or
`DELETE /api/tasks/<id>/followup`) drops them. A queue that survives a board
restart is delivered when the board starts.

---

[Back to the docs index](README.md)
