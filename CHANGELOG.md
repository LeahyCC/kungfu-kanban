# Changelog

All notable changes to Kungfu Kanban. Format follows
[Keep a Changelog](https://keepachangelog.com/); versions are semver-ish —
minor bumps for features, patch bumps for fixes. The board's status line
compares your clone against `origin/main` and offers a one-click update.

## [1.37.1] - 2026-12-29

### Fixed
- The **update available** button works on Windows again. It pulled the new code, then failed with "npm ci failed" and never restarted, because Windows could not start `npm` the way the board called it. If you hit this, run `npm ci` in the clone once and restart the board (#205).

## [1.37.0] - 2026-12-22

Cards asked for "opus" and the board said OPUS, so nobody noticed they were running on 5.5 after 5.6 came out. The board now shows the version, and says when Claude Code is too old for a new model (#203).

### Added
- Cards show the exact model once they start: `OPUS 5.5`, not `OPUS`. A finished card keeps the version that did the work, even if its model is changed afterwards. The drawer always has a **ran on** chip, with the full model id in its tooltip.
- Model pickers show what each name last ran as: `opus (last ran 5.5)`.
- When a new Claude model is out and the installed Claude Code is too old for it, the header's update button turns amber and names it: **get Opus 5.6, Sonnet 5.6**. An ordinary Claude Code release stays quiet. The board reads Claude Code's public changelog about once an hour for this.
- If an update succeeds but is still too old for the new model, the board says so. Homebrew's `claude-code` cask trails `claude-code@latest`.

### Fixed
- A card pinned to a full model id, like `claude-opus-5-6`, showed an empty model picker, and saving its edit form reset it to the default model.

## [1.36.0] - 2026-12-07

A reading pass. An audit walked five everyday tasks on a desktop and a phone and found sixteen places where the board hid, cut off or mislabelled what you needed (#201).

### Added
- A card that stopped on a refused command says so at the top of its drawer, in a sentence, with the command. **Continue without it** resumes the same session and tells the agent to finish without that command. The permission mode does not change.
- A finished card shows **The report**, the agent's closing message, above the log. In the log it sat above a dozen PR and cleanup lines.
- A filter that matches nothing says "No cards match" and offers **Clear filter**.
- The new-card form warns when a worktree card is set to `acceptEdits`, and **Use auto** fixes it in one click. Imports have warned about that pair since 1.35.0.
- Off a Mac, Ctrl+` opens and closes the terminal. ⌘J had no key there.

### Changed
- The drawer has one main button and it is the card's next step: Run before a card has run, **Merge PR** on a reviewed card with green checks, **Done** on a reviewed card with no PR. Run on a finished card reads **Run again**.
- Merging a PR with failing checks names them and asks again.
- **Bypass & re-run** is still offered on a blocked card but is no longer the first or the loudest choice. The card's error text leads with the follow-up and no longer suggests `bypassPermissions`.
- The **need you** chip always opens the list. On a wide screen the first click used to hide it.
- The error tracker lists open entries first, folds the same failure on several cards into one row, and keeps resolved entries under **History**. **Resolve all** is the main button while the Sensei is off.
- Card titles get three lines and the model line wraps. Group names get two lines. `WT` reads `WORKTREE`, `ctx 90%` reads `context 90% full`, and the folder chip shows the folder name on Windows too.
- Key hints show Ctrl off a Mac. "this Mac" reads "this computer". The two Mac-only settings say so.
- Three long hints are shorter: the error tracker's intro (60 words to 28) and both permission hints.

### Fixed
- On a phone, a blocked card opened a full-screen Sensei panel over the board on every load, and it said "watching" with the Sensei off. The panel opens only when you tap the chip, and says "off".
- On a phone, **Create & run** was cut off below the edge of the new-card form. It is pinned to the bottom, full width.
- Done cards showed four characters of their title ("Add…"). The title has the row to itself now, on two lines.
- Settings opens with what the server holds now. It used to fill from the page's own copy, so saving from a tab that was opened before a setting changed elsewhere wrote the old values back. A Worktree folder set through the API was wiped that way.
- A bad Worktree folder in Settings said "worktreeRoot must be an absolute path" and marked nothing. The message uses the field's label and the field is highlighted and focused.
- Text that measured under 4.5:1 contrast: idle slots, Done titles, log timestamps, priority marks and the Sensei buttons on the light theme.
- The log can be scrolled from the keyboard, the filter box shows when it has focus, and drawer buttons on a phone are 44px tall, up from 32.

## [1.35.1] - 2026-12-07

### Fixed
- Merge cleanup no longer leaves the worktree folder behind when git cannot delete it. On Windows git gives up with "Filename too long" on a deep `node_modules` path, and six merged cards in a row kept their folders. Git has already dropped the worktree from its list by then, so the board deletes the folder itself and goes on to delete the branches. If git still lists the worktree, nothing is deleted and the failure is reported as before (#200).
- Worktree cards are told that the board stops whatever is still running in their worktree when the run ends, and not to look processes up to kill them. Four cards had finished their work and then ended "Blocked on permission" trying to `Stop-Process` their own dev server (#200).
- A failed push or commit now logs the end of the output, not the start. A pre-push hook that printed a lot before failing filled the 500 characters the log keeps, and the reason was cut off (#200).

## [1.35.0] - 2026-12-01

### Added
- Settings > Cards has a **Worktree folder** field. Left empty, worktrees still go inside each repo at `<repo>/.claude/worktrees/`, and the hint under the field now says so (#198).
- Importing a worktree card that names no permission mode and would run in `acceptEdits` adds a warning to the error tracker. That mode stops at the first shell command, so the card would end in Review having done nothing useful. Write `permissions: auto` on coding cards (#198).

### Changed
- `POST /api/tasks` and `PATCH /api/tasks/:id` refuse unknown fields with a 400 that names them. `{"permissions": "auto"}` used to answer 200 and change nothing; now the error says to use `permissionMode` (#198).
- A card that is stopping answers 409 with "card is stopping" to edits and runs, instead of "task is running" and "already running" (#198).
- The Default permissions hint in Settings explains what `acceptEdits` blocks and suggests `auto` for coding cards. The kungfu-todo skill tells card authors the same (#198).

### Fixed
- A request body that is not valid JSON, such as a Windows path with single backslashes, got an HTML page with a stack trace full of local paths. Every `/api` error is now a short JSON `{ "error" }`, and an unknown `/api` route is a JSON 404 (#198).
- "OAuth session expired" now trips the board-wide logged-out notice, so the queue pauses instead of failing every card in turn (#198).
- Save and Cancel in Settings stay pinned to the bottom of the modal. On a phone the Cards tab is taller than the screen, and they used to scroll out of reach (#198).

## [1.34.0] - 2026-11-28

### Changed
- Card runs and follow-ups no longer load your MCP connectors. On a machine with 65 configured, every card was carrying 16,400 tokens of connector tool lists on each turn and took about two seconds longer to start. A card that needs one can turn them back on: tick **Load MCP connectors** on the card, or write `mcp: true` in an import file. Such a card shows `MCP` on its tile (#197).
- Existing cards get the new default too, on their next run or follow-up. If one of them was calling a connector, turn the box on for it.

## [1.33.0] - 2026-11-28

### Added
- `npm run flow-report` has two new columns: `contracts` shows what a card used and published, and `headStart` shows how long before the publishing card's PR merged it started (#194).
- Under the report's summary line, cards that waited with `uses`, waited with `after:` or did not wait each get their own line of totals (#194).

### Changed
- The **Not breaking** tooltip and confirm text on the Contracts tab now say more exactly which cards the mark frees (#195).
- Transcript and error notes about cleanup after a merge now start with `PR cleanup` instead of `PR watch cleanup` (#195).

### Fixed
- The Sensei's board snapshot reads the contracts index once for the merge check, not once for every card that used a contract (#195).

## [1.32.0] - 2026-11-28

### Added
- Merge gate: the board's merge button and the Sensei no longer merge a card built against a contract that has since had a breaking change. A merge made on GitHub still goes through, and the PR watcher leaves a note on the card (#190).
- On a blocked card the drawer disables the merge button and says why. A card with a session also gets a rebuild button. It uses the new `POST /api/tasks/:id/rebuild` route, which resumes the session and asks the agent to catch up (#190, #192).
- You can mark a breaking contract version as not breaking on the Contracts tab, and undo it (#191).

### Fixed
- A merge made with the board's merge button or by the Sensei now resolves the card's open errors and, with cleanup on, removes its worktree and branches. Before, neither happened (#189).

## [1.31.0] - 2026-11-27

### Added
- Each new version of a contract is now marked compatible or breaking, with a one line reason. The rules are in `docs/contract-compat.md`. Contracts are stored with LF line endings and no byte order mark, so a change of line endings alone no longer makes a new version (#185).
- A card now shows when a contract it was built against has a newer version. Unshipped cards get a badge on the tile, red if the change breaks them, and the drawer says the same. A breaking publish also adds a note to each unshipped card it breaks and sends one notification naming them. Queued cards get no note, and a card pinned to a version is never marked as broken. Re-run a card or send a follow-up to bring it up to date (#186).

### Changed
- When the queue looks for cards to start, it reads the contracts index once instead of once for every card it checks (#184).

### Fixed
- The version picker on the Contracts tab has its label beside it again. It marks each version after the first as breaking or compatible, and a line above the content gives the reason (#187).
- Docs: the contracts page matches what the board does now, and the missing 1.25.0 heading is back in this changelog.

## [1.30.0] - 2026-11-27

### Changed
- New mascot. A samurai replaces the cardboard robot: the helmet is the app logo, tab icon and home-screen icon, and the armored bust stands on the home page and the share image. Site copy that described the robot is rewritten to match.
- The frame behind the Sensei's icon is a plain tile. It used to be drawn as corrugated cardboard and duct tape.
- The app shell version is bumped, so an installed board picks up the new icons.

### Fixed
- Site: icon, logo and share image links carry `?v=2`. Browsers keep the site's icons for up to a year, so returning visitors would have kept the old art.

## [1.29.1] - 2026-11-27

### Fixed
- Site: `www.kungfu-kanban.com/` redirects to the bare domain. The old rule matched every path except the home page, so the home page was served at two addresses.
- Site: the compare and docs pages had no `<h1>`. Their top heading is one now and looks the same.
- Site: the home page title, description and heading say "Claude Code kanban board", the compare page title does too, and the sitemap dates are current.
- Site: the structured data listed macOS as the only operating system. It lists Windows and Linux too.

## [1.29.0] - 2026-11-15

### Added
- A follow-up sent while a card is running is queued on the card instead of refused with 409. It shows as a `✉ N queued` badge and a list above the follow-up box (the button reads **⏳ Queue**), and everything queued goes to the same session as one follow-up when the run ends, after the PR flow. `DELETE /api/tasks/<id>/followup` (or **clear**) drops the queue. The board's own follow-ups (CI fixer, Sensei) still get the refusal and retry on their next pass, so they cannot stack.
- `scripts/windows/supervise.js`: runs the board on Windows with no console window to close, restarts `server.js` whenever it exits (like launchd's `KeepAlive`), and stops it cleanly with `--stop` over IPC. `--install` writes the Startup-folder script. The server's own `git`, `gh` and `claude` children get no window either.
- `resumeInterrupted` setting, off by default: when on, a card a restart or crash cut short resumes its own session when the board starts.

### Fixed
- The board handles `SIGHUP` (Windows sends it when the console window is closed) and `SIGBREAK` (Ctrl+Break) like `SIGINT`: running cards are marked "interrupted by server restart" and state is flushed. Unhandled, they ended the board with no log line and killed every card agent.
- Every exit logs `board exit: <reason> (code N)` with a timestamp, so an overnight stop says why.
- A second follow-up sent to a card already waiting for a slot used to overwrite the first. Both are kept now.

## [1.28.0] - 2026-11-15

### Added
- `worktreeRoot` setting (`PUT /api/settings`). When set, the board makes each worktree card's worktree itself at `<worktreeRoot>/<repo folder>/kanban-<id>` and runs claude inside it, instead of `claude --worktree`, which only takes a name and always nests the worktree inside the repo at `.claude/worktrees/`. The branch is still `worktree-kanban-<id>`, files listed in `.worktreeinclude` are still copied in, and a card that already has a worktree keeps it. Unset keeps today's behaviour.
- When a worktree card's run ends (finished, failed or stopped), the board kills what is still running inside its worktree, such as a `next dev` or `next start -p 3123` the agent left up, and names each process on the card. A board terminal open in the worktree is left alone. Cards a restart or crash interrupted are reaped when the board starts again.

### Fixed
- Merge cleanup now deletes the `worktree-kanban-<id>` branch `claude --worktree` creates, when it has no commits beyond the base. The agent switches to its own feature branch, and only that one was deleted, so one stale branch piled up per merged card.
- On Windows, a worktree folder that survived `git worktree remove` (pnpm's `node_modules` and `.next`, briefly locked) is deleted when git no longer owns it, with retries. A failure is reported on the card.
- On Windows the process finder never matched anything: git prints worktree paths with forward slashes and Windows command lines carry backslashes, so merge cleanup killed nothing and dev servers kept the folder locked. Both spellings are searched now.

## [1.27.1] - 2026-11-15

### Changed
- The README is now a short front page. It leads with why the board saves tokens: each card runs in its own fresh session on its own model, so the Claude Code session you are steering stays small. The technical sections moved, text unchanged, into one file per topic under `docs/`, with an index at `docs/README.md`.
- New `docs/token-savings.md` explains the mechanism and says where a card is not worth it. There is no benchmark behind it and it claims none.
- The homepage leads with the same point: a new hero, a "where the tokens go" section, and feature and FAQ copy about context, per-card models and resumed follow-ups. `llms.txt` matches.
- The homepage no longer describes the Sensei as always on. The four forms, the feature grid, the Sensei band and three manual lines now say it is optional and off by default, as it has been since 1.26.0 (#179).

## [1.27.0] - 2026-11-15

### Fixed
- A failed fallback commit no longer stops the PR flow. When the agent had already committed, pushed and opened its own PR, the board's commit found nothing to commit, logged only the command line (git puts that reason on stdout, which the log dropped) and returned before the push and the duplicate-PR check. Six cards in one batch sat in Review with no PR attached. Now a failed or empty commit is logged with git's real output and the flow carries on: it pushes, then attaches an open PR the agent already made on the branch (`gh pr list --head`) instead of creating one.
- The `kungfu-todo` skill told sessions to read `manager.enabled` from `GET /api/config`, which has no such field. It now reads `config.enabled` from `GET /api/manager`.
- The `kungfu-todo` skill no longer reads `data/auth-token`. Its API calls use plain `curl` on a board with no token gate, and send `$KFK_TOKEN` from the environment on one with the gate on. Reading the file put the token in the session's transcript, and a `Read(**/auth-token)` deny rule blocked every call, so sessions could not check their own cards (#175).

### Changed
- The fallback commit stages tracked changes only (`git add -u`). Untracked files are listed on the card and left out; `git add -A` once shipped an auto-generated `AGENTS.md` in a PR.
- The PR flow never passes `--no-verify` to commit or push. A hook that fails is reported on the card with its output and the work stays in the worktree.
- The fallback commit message is the card title alone, with no "via Kungfu Kanban" line.
- The PR body is short: the agent's final report (as written when it fills in the repo's PR template, otherwise under `## Summary`, capped at 2000 characters), then the acceptance criteria as a `- [ ]` checklist. The card prompt is no longer pasted in, and em dashes are replaced with commas.

## [1.26.1] — 2026-11-09

### Fixed
- The `kungfu-todo` skill now warns about `Repo:`. In a card's header block (the `key: value` lines directly under the `##` heading) `repo` is an alias of `cwd`, along with `dir` and `directory`, so `Repo: /some/path` there silently sends the card to another working directory and `Repo: some-project` is rejected as a bad path and logged in the error tracker. One board collected eleven import errors that way. The skill now says to write `Repository:`, which the parser ignores and leaves in the prompt. Behaviour is unchanged; only the skill text is.

## [1.26.0] — 2026-11-06

### Changed
- **The Sensei now ships off.** Most boards are driven from a Claude Code session, and that session is the manager: it writes the cards, launches them, reads the PRs and merges them. A Sensei working underneath it pays twice for the same fix and can merge a diff nobody read. Tick "Sensei enabled" in the Manager tab and everything it has always done comes back, unchanged. Existing boards keep whatever is in their `data/settings.json`; this moves the default only, so untick the box to turn it off on a board you have been running (#172).
- Off no longer means deaf. A message you send yourself — the Sensei chat, the rail's Ask box, ⇪ Split into cards, 🥋 Ask the Sensei to fix these — still gets a real run and a real answer, because a chat box that silently swallows every message is worse than none. Such a run can only propose: its actions are held for your ✓ whatever autonomy the Sensei was left on, so asking a switched-off Sensei a question is not the same as switching it back on. Everything event-driven (card finished, new card, PR settled, the interval tick) does nothing while it is off (#172).
- The `kungfu-todo` skill now puts the calling session in charge instead of handing the batch to the Sensei. Owning the run was a conditional last section; it is the default now, and it spells out the whole lifecycle: confirm nothing else spawns or merges, launch, watch each card's CI and transcript, prefer a follow-up over a re-run, review every PR on its pushed head, then merge. It may merge a prose-only diff itself once checks are green, and must report and wait for a go-ahead before merging anything that touches code, tests or config (#172).

## [1.25.0] — 2026-10-21

### Added
- A card can wait on a contract with `uses: <name>` or `uses: <name>@<version>`, stored as `task.uses`. It stays in Queued until each named contract exists, and every new version starts waiting cards. This is weaker than `after:`: the contract was published, not the publishing card's code merged (#168).
- A card that `uses` contracts is now built against them. At launch each entry resolves (unpinned to the latest version at that moment, pinned to exactly that version), the full text goes into the agent's prompt under a header naming the version and sha256, and the card records `contractsUsed: [{ name, version, sha256 }]`. A re-run or a resumed follow-up resolves and records again. A contract that cannot be read fails the launch with a card error instead of running without it. The drawer shows one `built against api v1` chip per entry, sha in the tooltip (#169).

## [1.24.0] - 2026-10-21

### Added
- Contracts: named, versioned text files one card publishes and others read. A store and HTTP API (`/api/contracts`, list, latest, by version) keep every version with its sha256 (#165).
- A card can declare the files it writes with `publishes:` lines; when it finishes cleanly the board reads each one from the card's worktree and publishes it as a contract, recording `task.published` on the card (#166).
- A Contracts tab next to Archive lists each contract with its latest version, short sha, publishing card and time, and shows any version's content as plain text. Cards that published show a badge such as `api v2` and list every published version in their drawer. The tab refreshes live through a new `contracts` SSE event, sent when a version is published.

## [1.23.2] - 2026-10-21

### Added
- The kungfu-todo skill now has a section on managing a run: turn the Sensei and the PR watcher's auto-fixers off first, spawn, review and merge yourself, then restore them (#162).

### Fixed
- Sensei suggestions are dropped as soon as they stop meaning anything, instead of lingering until someone dismisses them (#163).
- The Sensei no longer dies with "Prompt is too long" on a machine with many MCP connectors. `--tools ''` only removed the built-in tools; the claude CLI still loaded every connector and skill from the global config, about 755,000 tokens of context for a one-line prompt. The Sensei now runs with `--strict-mcp-config` and `--disable-slash-commands`, and the same one-line prompt uses about 8,000. Cards are unchanged (#164, follows #163).

## [1.23.1] - 2026-10-20

### Fixed
- The flow report's queued wait now measures how long a card sat before any work began. Cards record `firstQueuedAt` and `firstStartedAt` once and never overwrite them, so a cooldown re-park or a re-run from Review no longer shrinks or inflates the wait. The board's own re-parks also leave `queuedAt` alone (#161).
- A card merged straight from Review no longer gets a `doneAt` in the same moment as `prMergedAt`. `doneAt` is now only stamped when a person or the Sensei marks the card done, so done-to-merged measures real approval-to-merge time (#161).
- The board's automatic CI fixes are no longer counted as follow-ups, and a follow-up is counted when it starts rather than when it is queued, so a card dragged or deleted in between counts nothing (#161).
- The flow report shows a card's real status; the error flag only appears for cards still in Review. The archive reader is shared between the board and the report scripts, and the PATCH route no longer writes status outside `setStatus` (#161).

## [1.23.0] - 2026-10-20

### Added
- Cards now record when they were last queued and last done, how many follow-ups they got, and how many times they were sent back from review. Every status change goes through one place (`lib/transitions.js`) so the stamps are the same whoever moves the card (#159).
- `npm run flow-report` prints a table of queued wait, follow-ups, send-backs and done-to-merged time per card, with medians. Cards from before this release show blanks (#159).

## [1.22.1] - 2026-10-20

### Fixed
- Two servers starting at the same moment can no longer both take the single-instance lock. A stale lock is renamed away instead of deleted, so only one starter can clear it, and a rename blocked for a moment by antivirus is retried instead of skipped (#157).
- Windows cards are only told there is no python when `where.exe` finds no interpreter outside the Store stubs (#156).
- express 5.3.0 and playwright 1.64.1 (#146, #145).

## [1.22.0] - 2026-10-20

### Added
- When a card's PR merges, the board removes what the card left behind: processes still running in its worktree, the worktree itself, and the local and remote branch. On by default; turn it off with "clean up worktree and branches after merge" in Settings (#150).
- Every card prompt now tells the agent to run long commands in the foreground, since a headless session ends with its turn and nothing comes back for a background job. On Windows it also says there is no python (#148).
- CI runs the test suite on Windows as well as Ubuntu and macOS (#151).

### Fixed
- The board no longer crashes when a prompt is too long for the Windows command line. Sensei, card and follow-up prompts go to `claude` on stdin, a spawn that throws is logged on the card, and an unhandled rejection is logged instead of killing the server (#153).
- A failed save of `tasks.json` or `settings.json` is logged and retried instead of crashing the board. Each write uses its own temp file, and renames retry while Windows holds the file (#149).
- On Windows a second server could start on the same data folder, because the single-instance lock relied on `ps`. The lock now checks the process another way on Windows and is created exclusively (#149).
- A worktree card that hit an error after committing still gets its PR opened or recorded, so its `after:` dependents are released when it merges. Uncommitted leftovers from the failed run are not committed (#147, fixes #85).
- Conflict-fixer cards run at the parent card's permission mode instead of always at acceptEdits (#154, fixes #70).
- The dependency badge tooltip no longer double-escapes `&`, inline code inside link text renders, and a locked transcript file no longer stops the server from starting (#152, fixes #65, #66, #67).
- The version-update tests pass on machines with `core.autocrlf=true` (#151).

## [1.21.1] — 2026-10-11

### Fixed
- The ⬆ Update button fast-forwards when local `CHANGELOG.md` and `package.json` edits are a version bump origin/main already contains, or generated formatting / a version field origin has already moved past. An edit origin does not have, and any other local file the merge would overwrite, is left in place and the update still aborts.

### Changed
- README screenshots match the console board (#142).

## [1.21.0] — 2026-09-29

### Changed
- The board is a console. Charcoal ground, Geist, amber for actions, and a colour rule per column (grey, blue, amber, violet, green). The header carries agents, the 5-hour window, and system status. Done is a compact list. A Sensei rail sits on the board.
- Archive scrolls inside the locked shell. The homepage follows the site design, including the phone layout: sections stack, and the board preview scrolls sideways.
- On a phone the board shows one column at a time. A card opens as a full-screen sheet with move buttons, and the Sensei inbox covers the screen.

## [1.20.1] — 2026-09-29

### Fixed
- Shadow routing pins Jev to `jev-1.13.0` and stores the version that answered. A score outside 0 to 2 is ignored and asked again on a later run. `npm run jev-report` shows each pick's confidence and Jev version.
- Tests keep their scratch data to themselves, the layout test no longer waits out a looping animation, and live-shell pty tests are skipped on Windows (#137, #138, #139).

## [1.20.0] — 2026-09-18

### Added
- Shadow model routing. With `KFK_TYPESAFE_KEY` set, a card's first run asks
  TypeSafe's Jev classifier how hard the card is and records the model it would
  pick (`jevRoute` on the card). It routes nothing; the card still runs on its
  own model. `npm run jev-report` compares those picks with the model each card
  actually used, its cost and its outcome.

## [1.19.0] — 2026-09-10

### Fixed
- Importing a card with an absolute Windows path (`C:\Users\...`) or a UNC
  share (`\\server\share\...`) as its `cwd` no longer silently drops the
  override in favor of the board default — both shapes are accepted and
  normalized to forward slashes. Any `cwd` value that still fails validation
  now shows up as an import-tracker warning naming the card instead of
  vanishing without a trace.
- The CLI's "It may not exist or you may not have access to it" wording for
  an unknown/inaccessible model is now caught by the model-fallback detector,
  and a card set to a full model id (e.g. `claude-sonnet-4-5`, settable via
  `PATCH /api/tasks/:id`) now falls down the ladder like a short alias does.
- Cards imported into the same group no longer serialize to one running at a
  time — a batch's cards now share the board's normal `maxConcurrent` slots,
  the same as ungrouped cards. `after:` chains already order anything that
  actually needs to run in sequence.
- A `POST /api/tasks/:id/run` (or delete) landing in the brief window between
  a launch being committed and its child process actually spawning no longer
  gets a confusing response — `isRunning()` now covers that window too, so a
  follow-up resume that's still spinning up can't be raced into a fresh run.

### Added
- Opening a card's PR prefers the run's own final report over the raw task
  prompt when that report already fills in the repo's PR template, drops the
  "Opened by Kungfu Kanban" footer for a repo whose `CONTRIBUTING.md` forbids
  tool attribution, and adds a board-wide **credit Kungfu Kanban in opened
  PRs** toggle (Settings › System) to drop it everywhere instead.

## [1.18.1] — 2026-09-03

### Fixed
- Run on a card with a pending follow-up resumes its session instead of
  starting fresh.
- A done card whose PR has not merged yet is hot-polled while something is
  queued behind it, so `after:` dependents launch within about a minute of
  the merge instead of the full watch interval.

## [1.18.0] — 2026-08-12

### Added
- **Clear-cooldown button.** The ⏳ countdown chip now carries a ✕ that lifts
  the subscription cooldown (`POST /api/cooldown/clear`) after a confirm,
  pumping the queue immediately. For when the limit no longer applies — you
  logged the CLI into another account or upgraded your plan; before this, the
  only way out was editing `settings.json` around a server restart, which the
  shutdown flush silently clobbers (it rewrites in-memory state over the
  file). Clearing while the limit still applies is harmless: the next launch
  re-trips the cooldown.

## [1.17.0] — 2026-08-12

### Added
- **Background tone picker in Settings › Appearance.** The accent colour has
  been choosable for a while; the paper under it has not, and the dojo's warm
  brown-black was the whole look whether you wanted it or not. Four tones now
  sit above the text-size slider: **dojo** (the warm rice paper, unchanged and
  still the default), **graphite** (cool neutral near-black), **midnight**
  (slate blue) and **obsidian** (true black). Each one re-tunes only the
  neutral family — paper, ink, rules, shadows, the ink slab, and the three
  belts that were browns rather than hues — so a custom accent still lands
  exactly where the picker put it. Like every other Appearance control it is a
  per-device preference in `localStorage`, applies live with no reload, and is
  stamped by the pre-paint script so there is no flash. Every tone clears WCAG
  AA (4.5:1) on all three papers in both themes, and leaves the slab's
  hardcoded transcript colours at or above the ratios they hold today
  (`public/style.css`, `public/js/appearance.js`).

### Changed
- **The browser chrome, the terminal and the first-paint shell follow the
  tone.** `theme-color` now reads the live `--paper-0` instead of assuming the
  dojo's paper, the xterm panel resolves its surface from the slab tokens at
  open time rather than baking `#1A1714` into a JS object, and the critical
  inline CSS in `index.html` goes through the tokens with the dojo values as
  fallbacks. That last one also removes the second hand-maintained copy of the
  palette that the file's own comment warned about
  (`public/js/chips.js`, `public/js/term.js`, `public/index.html`).

## [1.16.0] — 2026-08-03

### Added
- **Real-browser verification for UI cards.** Every card prompt now carries a
  standing convention (`lib/runner.js`): work that touches UI must be proven
  in headless Chromium before the agent reports done — `npx playwright
  screenshot` for quick proof, a throwaway `npm i --no-save playwright` script
  for clicks / console errors / computed styles — static code review alone no
  longer counts. The Sensei enforces it at review time: a UI
  diff whose result shows no browser evidence gets a follow-up asking for the
  check instead of an approval. Playwright is deliberately **not** baked in as
  a dependency — `npx` caches per-machine, so nothing lands in `npm install`
  or CI.

### Changed
- **CLAUDE.md gained a PR protocol** for contributors (human or agent),
  written down after #128: date the changelog section in the PR itself, no
  `postinstall` downloads or dep promotions for ambient tooling, no global
  env/resolution changes (NODE_PATH) for single use cases, UI test plans show
  browser evidence, no AI attribution footers.
- `scripts/check-release.js`'s in-flight verdict no longer claims "the
  release card renames that section" (release cards are gone since automatic
  releases) — it now warns that merging with notes under `[Unreleased]`
  releases nothing.

## [1.15.4] — 2026-08-03

### Changed
- **The phone toolbar shrank from 3 stacked rows (~157px) to one (60px).**
  `#sysStatus` now collapses to its status dots + the claude-CLI update
  button, with the descriptive version/gh text behind a tap (still shown in
  full on wider screens); the `parallel` concurrency stepper moved into
  ⚙ Settings → Cards, since it's set-once-and-forget and was crowding the
  row; and the Terminal toggle drops its label to an icon on phones. `＋ New
  cards` becomes a thumb-reachable floating button anchored to the bottom of
  the screen (respecting the safe-area inset) instead of taking its own row,
  and the board reserves space at the bottom so it can't cover the last card.
  Extends the real-browser layout regression suite added in #125 with a new
  toolbar-height/reachability check.

### Fixed
- **New cards created from the composer ignored the board's default permission
  mode.** The composer prefilled its permission dropdown from a sticky
  per-browser pref, which won over `defaultPermissionMode`. A remembered
  `acceptEdits` then silently downgraded every hand-made card — and since a
  headless card has no way to answer a Bash approval prompt, it hard-blocked on
  the first command it ran (even a read-only `ls`/`grep`). The board default now
  wins; the dropdown is still editable per card. (#127)

## [1.15.3] — 2026-08-03

### Fixed
- **The layout viewport widened past the screen at 390–393px wide.** `.app-status`
  (the header's chip row) is a nowrap flex row; at exactly those widths its
  natural content outgrew the header before the existing ≤360px wrap rules
  kicked in, so the browser grew the layout viewport to fit it — and every
  `position: fixed; right: 0` panel (card drawer, terminal, modal centring)
  anchored to that wider viewport instead of the real screen. The header and
  status row now both wrap under the same ≤700px breakpoint the board already
  stacks columns at, so the row folds onto a second line instead of pushing
  the viewport wider. With every alert chip visible at once (📡 offline, ⚡
  reconnecting, 🔐 logged out can genuinely co-occur) the row could still
  overflow by 100px+ even with the header wrapped; `.app-status` now wraps
  independently of its parent.
- **Text fields zoomed the whole page on focus in iOS Safari.** Anything under
  16px triggers it; most inputs, textareas and selects sat at 14px or smaller.
  They're pinned to 16px on touch devices now.
- **Several controls fell short of the 44×44 CSS px touch target** — the tab
  bar, ⌫ Clear, ↑ update / ⬆ update, the skip-link, and the filter/parallel
  inputs. The three where growing the visible box would have been fine
  (filter, parallel-count) got real min-heights; the rest grow an invisible
  `::after` hit strip instead, so nothing about their look changes.
- Added `e2e/mobile-layout.spec.js`, a real-Chromium regression test
  (`npm run test:layout`, touch-emulated at 360/390/393/412/430px) covering all
  of the above — a resized desktop browser still reports `(hover: hover)` and
  `(pointer: fine)`, so it can't see the `(hover: none)` rules these fixes
  depend on, or measure computed layout the way a CSS-text assertion can. It
  downloads a Chromium build, so it runs as its own `layout` job in CI rather
  than in `npm test`.

## [1.15.2] — 2026-08-03

### Fixed
- **Cards no longer show the same message twice in a row.** A run ending on
  plain text streamed that text as an `assistant` transcript entry, then
  unconditionally re-appended the identical text as a separate `result` entry
  — the transcript rendered the same message back to back. The `result` entry
  is now skipped when it exactly echoes the last streamed `assistant` text,
  while `resultText`/`stats`/`error` still persist and broadcast either way.
  Fixes #122.

## [1.15.1] — 2026-08-03

### Fixed
- **Prompts starting with a hyphen no longer fail the run.** A card whose
  prompt opened with a `---` divider, a `- bullet`, or a `--flag-looking`
  phrase died instantly with `error: unknown option '...'` — the CLI's own
  argument parser read the value after `-p` as a flag. Every `-p` call site
  (card launch, follow-up resume, the Sensei, and card drafting/import) now
  passes a literal `--` before the prompt.

## [1.15.0] — 2026-07-31

### Added
- **One ＋ New cards button.** The toolbar's ＋ New card and ⇪ Import pair is
  now a single button that opens the composer — the same prompt box, project /
  model / effort / permissions row, and the three ways out (✨ Improve prompt,
  ⇪ Split into cards, ▶ Create & run / ＋ Add to backlog) that used to appear
  only on an empty board. Import did not go anywhere: ⇪ Split into cards still
  hands off to it with your text and project carried across, and `i` in the
  command palette still opens it directly.
- **⌫ Clear on the Done column.** Done was the one column that only ever grew.
  Its header now carries a Clear button that empties it in a single request,
  after a confirm naming the exact count. Cards are **archived, not deleted** —
  they go where the daily sweep already sends them and stay readable under
  Archive, so clearing is never destructive. The button hides itself when Done
  is empty and clears every Done card even while a board filter is narrowing
  what you can see.

### Changed
- The empty board now points at ＋ New cards instead of embedding a second copy
  of the composer. Two live copies would have collided on their shared element
  ids, and a half-typed prompt now survives closing the modal.
- `sweepArchive()` takes an `{ all }` option so the nightly age-based sweep and
  the manual Clear share one implementation. `{ all: true }` also works when
  auto-archiving is switched off (`archiveDays: 0`), which is what makes the
  button honest on boards that never sweep on their own.
- `POST /api/tasks/archive-done` is the new endpoint behind Clear. It resolves
  each archived card's open errors and pumps the queue afterwards, since an
  archived dependency counts as met and may unblock a waiting card.

## [1.14.0] — 2026-07-30

### Added
- **Per-action automation switches.** Semi used to hold back four verdicts as
  one bundle — approve, retry, follow-up, merge — so "merge green PRs yourself,
  but ask me before approving anything" was not expressible; the only way to get
  auto-merge was Auto, which grants everything. A new **Act without asking**
  group under the autonomy ladder releases them one at a time. Unchecked is the
  Semi that has always been described, so nothing changes until you tick a box;
  Suggest and Auto still override the group entirely, and it dims to say so.
- **The PR watcher's two auto-fixes split into two switches.** One flag used to
  govern both resolving merge conflicts (a merge commit pushed to your branch)
  and fixing red CI (a fresh agent run on the card's own session) — quite
  different amounts of trust for one checkbox. ⚙ Settings → System now has one
  each, both on by default. Verified-infrastructure failures are still never
  auto-fixed, on either setting.
- **Transcript timestamps.** Every entry carries an `HH:MM:SS` gutter (full date
  on hover), stamped once in `appendTranscript` so all ~18 call sites get it and
  live SSE entries stamp themselves on arrival. Entries written before this
  release have no clock and simply show none.

### Fixed
- **The card transcript never scrolled to its own bottom** — opening a card
  showed the beginning of the run and hid the newest output, which is the part
  you opened the card for. Two causes, both in one CSS rule: transcript entries
  were flex children with the default `flex-shrink`, so they squeezed to fit
  instead of overflowing; and `content-visibility: auto` left off-screen entries
  unlaid-out, so the `scrollHeight` read when pinning was 470px against a real
  2199px and the pin landed near the top. Entries are `flex: none` now and the
  skipping is gone (`planTranscript` already caps the DOM at 500 entries, which
  is what it was for). Opening a card lands on the newest line, and the existing
  follow-the-tail behaviour during a run now has real numbers to work with.

### Changed
- The test harness's fake DOM models `textContent` as the real one does,
  aggregating child nodes instead of shadowing them with its own property.

## [1.13.1] — 2026-07-30

### Fixed
- **Collapsing a batch closed it in every column.** The collapsed set was keyed
  by group name alone, so folding away a finished batch in Done also folded the
  same batch's cards in Backlog and Review — the whole board's worth of that
  batch vanished from one click. Keyed per column now (`<column>|<group>`), so
  each stack folds on its own and survives a reload that way. Legacy bare-name
  entries in `localStorage` are dropped on load.
- The ✕ delete key on a Done card sat on top of the SHIPPED seal (and the
  rainbow ring on ultracode cards), so every finished card carried a small
  clashing box in its top-right corner. It now stays hidden until you reach for
  the card, and drops clear of the seal when it appears. Touch screens, which
  have no hover, still show it — moved down out of the seal's way.

### Changed
- **The card drawer stopped shouting.** Its meta row wrapped to six lines of
  uppercase mono — an absolute repo path, a full session UUID, a full PR URL,
  and three separate run-stat chips — which buried the two chips that actually
  matter (CI state and blocked dependencies). Long values now show their short
  form with the full string in the tooltip (`cwd: carzilly_redesign`,
  `⧉ resume session`, `PR #159`), created/updated share one chip, and turns ·
  duration · tokens share another. Same information, roughly half the rows.

## [1.13.0] — 2026-07-29

### Added
- **Every card has its own terminal.** ▸_ Terminal in a card's drawer opens a
  shell **in that card's own working tree** — the git worktree the agent ran in
  when the card used one, not the parent repo — so `git diff`, the test suite,
  and `claude -r <session-id>` all land where the work actually happened. The
  path is shown in the panel bar, because running the tests in the wrong tree is
  a confusing way to lose ten minutes. One shell per card: closing the card and
  reopening it reattaches to the same session with its scrollback, and ⏻ kill
  ends it and hands you a fresh one in the same tree. Cards of any status get
  one — on a running card to watch what it's doing, on a finished one to check
  what it did.
- One xterm instance serves both surfaces (the board's ⌘J sheet and the open
  card), moving between them rather than paying for a second renderer;
  switching reattaches to whichever session belongs to that surface, and both
  keep running server-side regardless.

### Fixed
- The release script's success line printed the version twice
  (`✓ released v1.12.0 — v1.12.0 — …`) because the title already carries it.
  Cosmetic, and only in the CI log — the published release title was always
  correct — but it shipped in #115 and #117, so it's fixed here.

## [1.12.0] — 2026-07-29

### Added
- **A release is cut on every merged PR.** Four versions (1.8.0 through 1.10.1)
  reached `main` without ever being tagged, because cutting the tag and the
  GitHub Release was a manual step nobody owned. Merging to `main` now runs
  `scripts/cut-release.js`: it reads the version, and if there is a dated
  `## [X.Y.Z]` section for it that isn't tagged yet, creates the annotated tag
  and publishes the Release with that section as the notes. Tag and Release
  only — it never commits, so `main`'s ruleset can't block it. A PR that bumped
  no version, or left its notes under `[Unreleased]`, releases nothing and
  stays green. The convention that makes it work: **PRs write their changelog
  section dated**, not under `[Unreleased]` (see CLAUDE.md and the PR
  template). Publishing is opt-in when run by hand — a bare
  `node scripts/cut-release.js` prints what it would do and exits, because the
  first local smoke run of it published a real v1.12.0 that had to be deleted
  from the feed. CI passes `CI=true`; a human passes `--yes`. (#113 dated the
  1.11.0 section this builds on; #115 shipped the automation itself.)
- A release no longer has to cite **its own** PR. The audit reconciles every PR
  merged since the prior tag against the release section, and the release's own
  merge commit joins that range the instant it lands — so the section had to
  reference the PR that wrote it, which you can only manage by amending a PR
  after opening it. It cost the automation its first run: #115 merged, the audit
  failed on the missing `#115`, `test` was skipped, the `release` job never ran,
  and nothing was tagged. The PR whose merge commit is HEAD is now exempt. On a
  `pull_request` the checked-out HEAD is a merge preview with no
  "Merge pull request #N" subject, so nothing is exempt there and the PR-time
  audit keeps its full strength.

### Fixed
- **The terminal no longer scrambles fast typing.** Each keystroke was its own
  POST, and concurrent requests have no ordering guarantee — so typing quickly
  (or holding a key down, or being on a tailnet where the round trip is tens of
  milliseconds) could deliver `ls` to the shell as `sl`. Caught in the wild:
  `echo "shell=$SHELL…` arrived as `echo "shell$=HSLEL zs=hZ$SH_VESROIN…`.
  Sends are now serialized — one request in flight, anything typed meanwhile
  coalesces into the next — so a burst costs *fewer* requests than before, not
  more, and arrives in order. A failed send no longer wedges the queue or
  raises an unhandled rejection either. Shipped to `main` as 1.11.1 in #114 but
  never tagged — its notes were undated, which is the exact hole the automation
  above closes, so it is released here instead.

## [1.11.0] — 2026-07-29

Bookkeeping: this section is **four versions wide**. 1.8.0, 1.9.x, 1.10.0 and
1.10.1 all merged to `main` without ever being tagged, so their notes ship
here rather than as releases of their own — the same call the 1.8.0 note made,
applied to everything that piled up behind it. The last tagged release was
1.7.1 (2026-07-28); this one covers the 27 commits since. Individual entries
carry their own `(v1.10.0)`-style markers where the version mattered.

### Added
- **A built-in terminal (⌘J).** A real shell on the host — your `$SHELL`,
  your `~/.zshrc`, your starship prompt, your aliases — in a panel at the
  bottom of the board. It is a genuine pty, so colours, job control, and
  full-screen TUIs (vim, lazygit, `claude` itself) all work, and resizing the
  window resizes the shell. Sessions live on the SERVER: closing the panel or
  reloading the board leaves whatever you started running, and reopening
  reattaches with scrollback — including from your phone over the tailnet.
  Several shells can be open at once (tabs in the panel bar, ⏻ kill ends one
  for good). No native module: the pty comes from Python's stdlib via
  `lib/ptyhost.py`, so the install stays `git pull && npm i`.
  Off switch: ⚙ Settings → System → "built-in terminal" (it is a shell behind
  your board token; turning it off also ends any open sessions).
- **The board now says WHY CI is red when it's the GitHub account, not the
  code.** When a PR's checks settle red, the watcher probes the failed run's
  jobs once; jobs that died with no runner assigned (`runner_id 0`, zero
  steps) are the Actions billing/spending-limit signature. The card gets a
  "⛔ CI blocked — GitHub account" badge quoting GitHub's own annotation
  ("recent account payments have failed…"), the drawer spells it out, one
  notification fires per red spell, the auto CI fixer stands down (no session
  resumes burned on failures no push can fix), and the Sensei snapshot
  carries `infra: true` with explicit do-not-retry guidance. (v1.10.0)
- **The empty board is now a composer.** A quiet dojo opens with a prompt box
  and the settings that matter — project, model, effort, permissions, and
  worktree+PR — plus four ways out: ✨ Improve prompt (rewrites what you typed
  to be sharper and self-contained, with an undo; it creates nothing),
  ⇪ Split into cards (hands the text to the Sensei's drafting flow with your
  project carried across), ▶ Create & run, and ＋ Add to backlog. ⌘↵ in the box
  creates and runs. Your last-used settings are remembered per device.
- `POST /api/prompt/improve` — sharpen one prompt in place. No cards, no board
  side effects.
- **Board defaults for model and effort.** ⚙ Settings gains "Default model" and
  "Default effort" — a card left on `default` now resolves to the board default
  at launch (fresh runs, follow-ups, and the fallback ladder all respect it; an
  explicit card choice always wins). The card editor's `default` options stop
  being a mystery: they read `default (sonnet)` / `default (CLI picks)`.
- **Ultracode cards wear the rainbow.** Max-effort cards get a rainbow ring
  that shifts continuously through the spectrum, plus a 🌈 max badge, so
  full-power runs are unmissable. The spin animates a registered `<angle>`, so
  it repaints only the 2px ring and stops under reduced-motion.
- **Appearance settings.** A new tab in ⚙ Settings, saved per device: theme
  (night / day / follow the OS), text size, accent colour (seven swatches plus
  a custom picker — the whole vermillion family, including on-accent contrast,
  is derived from your choice), 🌈 rainbow mode for every card, compact
  density, and a per-board reduce-motion switch. A custom accent is never
  allowed to render link text below AA: the derived ink shifts away from the
  card surface only as far as 4.5:1 demands, so a mid-tone or very bright
  pick stays readable on both dojos.

### Changed
- **The card transcript reads like a terminal.** A tool call used to wrap
  across four or five lines, so a run of `gh api … | jq …` calls was a wall of
  monospace with the tool name buried in it. Each call is now one line: a
  vermillion `❯` prompt, the tool name bright, its argument dimmed and clipped
  with an ellipsis. Hover for the full text, click the row to unclip it.
- **Settings is four short tabs, not one wall.** The modal grew past the point
  of being scannable, so it's now Cards / Appearance / Alerts / System, each a
  handful of related fields, opening on Cards.
- The SHIPPED seal no longer has its top edge clipped (cards carry paint
  containment from `content-visibility`, so the stamp's overhang was cut off),
  and it straightens as you hover the card.
- **Logged-out guard.** When a run or Sensei pass dies on "Not logged in", the
  board trips one deduped ⚠ entry plus a 🔐 chip, pauses auto launches and
  Sensei triggers, and requeues the victim card — instead of spamming the
  activity log on every interval. Every human-initiated run stays ungated as
  the probe (Run button, drawer follow-up, Sensei chat), so after
  `claude /login` any success clears the gate and resumes the queue.

### Fixed
- **A red PR no longer re-fires on every CI attempt.** The PR watcher compared
  each sweep's failed checks against the immediately previous sweep, so a new
  CI attempt on a red PR (push or re-run) — which passes through a pending
  phase and re-settles with the same failed set — read as a fresh failure every
  time: a duplicate `ci-failing` error entry, a notification, and a Sensei
  re-invoke per attempt (~50 duplicates and ~10 sensei runs in 40 minutes while
  Actions was billing-blocked). The watcher now remembers the last **settled**
  outcome and only fires when a settled state genuinely differs — a different
  failed set, or recovery to green — while pending phases in between are
  no-ops. This is the other half of the v1.10.0 account-block work: that one
  stopped the *auto-fixer* and the Sensei from acting on a billing block, this
  one stops the watcher from re-reporting the same red set at all. The verified
  `infra` verdict now also survives the pending phase, so a card keeps its
  "⛔ CI blocked" badge across a re-run instead of losing it the moment the
  counts blank. The 60s hot poll is unchanged. (v1.10.1)
- **A stray second server drove the board for six days.** A card's own smoke
  test on 2026-07-22 backgrounded `node -e "require('./server.js')"` in the
  checkout and leaked it. It never held `:4747`, so nothing looked wrong — but
  it ran a full automation loop against the real `data/`: a Sensei pass every
  five minutes whose CLI could not authenticate (**1331** `Not logged in` rows
  in the error tracker), a second inbox watcher racing the first (duplicate
  imports, "could not archive" errors, one duplicate card launched and failed),
  and a second PR watcher. The port was never a lock — a scratch server picks
  its own — so the **data dir** is one now: a second server against the same
  `data/` refuses to start and says who holds it. It waits out a
  `launchctl kickstart -k` handover, takes over a lock whose process is gone,
  and ignores a garbage lock file, so the board can't be stranded by one.
- **▶ Run looked broken on a card that couldn't start yet.** A card with an
  unmet dependency (or a full board, or a gate up) is parked rather than
  launched — correct, but the drawer's Run button ignored the answer entirely
  and the board only explained the dependency case, so the click just seemed to
  do nothing. Every refusal now carries a reason and every Run path shows it:
  `⛓ queued — waits on <card>`, `— all 4 run slots are busy`, `— subscription
  limits are cooling down`. ⚡ Bypass & re-run no longer claims a parked card is
  "running unrestricted".
- **Merged PRs left their cards stuck in Review.** When the executing agent
  opened its own PR under its own branch name, the card's `gh pr create` came
  back "already exists" and the card kept `prUrl: null` — and the PR watcher
  skips cards with no PR URL, so merging the PR never shipped the card and
  every dependent stayed queued behind it. Six cards sat that way on
  2026-07-28. The sweep now backfills a missing PR URL first: it reads the
  branch out of the card's own worktree and asks GitHub which PR belongs to it,
  so a merge always moves the card to Done no matter who opened the PR.
- **A failing card reported "claude exited with code 1" and nothing else.** The
  CLI writes its own failures to stdout (the result event) with stderr empty,
  so stamping the exit code over `task.error` discarded the only text the
  auth-gate, cooldown, and offline detectors match on. A logged-out CLI failed
  cards one at a time instead of pausing the board once; the real message is
  now kept.
- **The Sensei logged the same unactionable error every five minutes.** A CLI
  that answers with its trouble in prose ("Not logged in · Please run /login")
  still reports success, so the decision JSON failed to parse and the run was
  logged as a plain error — 1331 identical entries accumulated over six days,
  and the auth gate was *cleared* on the way past. Both the errored and the
  unparsable paths now trip the right gate (limit → cooldown, logged out →
  auth gate) and log one pause; the gate clears only on a parsed decision, and
  an errored run reports its stderr.
- **ntfy push spammed the server log.** A topic that isn't a legal ntfy topic —
  including the common trick of editing it to disable push — was POSTed anyway
  and earned an HTTP 400 per notification. An invalid topic now means push is
  off.
- **A raced inbox import logged a permanent "could not archive" error.** Two
  scans of the same file left the second one unable to move an already-archived
  file, so the tracker carried an open error claiming the card would re-import
  when it never would. Gone-means-archived is no longer an error.
- **✨ Draft and ↻ Refine killed the agent they had just spawned.** The
  cancel-on-disconnect guard hung off the *request*'s `close` event, which
  modern Node emits as soon as the body has been read — about 16ms in, long
  before the agent finishes — so every draft died instantly with an empty error
  that echoed the whole prompt back. The guard now hangs off the *response* and
  distinguishes "we answered" from "the connection dropped", so cancelling
  still stops the run and burns no usage. Regression test covers both paths.
- Agent-call failures report the CLI's own reason (usage limits, auth, model
  errors) instead of a wall of echoed prompt: a non-zero exit still carries the
  cause as JSON on stdout, which the error path used to discard.
- **No more double-refresh after updates.** The service worker serves the
  cached shell first, so the update flow's automatic reload still showed the
  old UI and a manual second refresh was needed. The page now reloads itself
  once when a new shell version takes control — board self-updates and deploys
  land on screen without touching ⌘R.
- **`gh pr create` racing a card's own agent no longer strands the card.**
  When a card's agent opened its own PR before the board's PR flow ran, `gh`
  refused the duplicate and the card was left with `prUrl: null` — no diff, no
  checks, nothing for the merge flow to act on — and got logged as an
  operational error even though the PR existed. `gh`'s failure message
  carries the existing PR's URL; the flow now recovers it and records the
  card as opened instead of erroring. Any other `gh pr create` failure still
  behaves as before.

### Merged in this release

Every PR since v1.7.1 — four versions' worth, listed because the notes above
are grouped by theme rather than by version:

- #112 — Built-in terminal (⌘J) + terminal-style transcript rows (v1.11.0)
- #111 — Compare settled-to-settled in trackChecks (v1.10.1)
- #110 — Show in-app why CI is red when it's the GitHub account, not the code (v1.10.0)
- #109 — One automation loop per data dir (v1.9.3)
- #108 — Judge PR ownership by the card's createdAt, not its last run
- #107 — Harden PR adoption after adversarial review
- #106 — Reconcile merged PRs whose URL never reached the card (v1.9.2)
- #105 — Keep the PR link when `gh pr create` says one already exists
- #104 — Composer empty state, and fix ✨ Draft killing its own agent (v1.9.0)
- #103 — Keep a custom accent above AA as link text
- #102 — Board defaults, rainbow ultracode, appearance settings, logged-out guard (v1.8.0)

## [1.7.1] — 2026-07-28

### Added
- **Archive tab.** Done cards swept out of the board by `archiveDays` are no
  longer gone from sight: a third tab browses `data/archive.jsonl` newest-first
  with search, per-week throughput, per-repo counts, and token totals
  (`GET /api/archive`, `GET /api/archive/:id`). Rows expand to the full prompt
  and result; PR links come along. Read-only — restore can come later if it's
  ever missed.
- **Command palette + global shortcuts.** `⌘K` (or `?`) opens a palette that
  runs commands and jumps to cards by fuzzy title/prompt match; `n` new card,
  `i` import, `/` focus filter, `1`/`2`/`3` switch tabs. Shortcuts never fire
  while typing or while a modal/drawer is open, and the empty palette doubles
  as the shortcut cheat-sheet.
- **Usage budget enforcement.** The 5-hour ⛽ budget (`usageBudgetM`) now has
  teeth: when rolling output-token burn meets it, auto launches pause and
  manual runs park in Queued — exactly like the subscription cooldown — and
  the chip shows "5h budget spent · paused". Flow resumes on its own as the
  window slides; the escape hatch is raising or clearing the budget in ⚙
  Settings. The Sensei also sits out while the budget is spent.

### Changed
- Archive tab polish: titles ellipsize so meta columns stay aligned, rows share
  the board's hover/focus treatment, timestamps carry the full date on hover
  (`<time>`), and empty states now match the rest of the app — distinguishing an
  empty archive from a search with no matches.

### Fixed
- Offline-guard error entries were stored under the wrong kind (`run-failed`)
  because `offline` was missing from the error tracker's kind whitelist — so
  they never auto-resolved when the connection came back and sat in the ⚠
  tracker until dismissed by hand. Found while wiring the budget guard's
  entries the same way; both kinds are whitelisted now, with a regression test.

### Notes
- Cards imported from GitHub issues already auto-close their source issue on
  merge (`Fixes #N` in the PR body) — now locked by a regression test. Known
  limits, accepted: retargeting a card's repo after import can point `#N` at
  the wrong repo, and PRs into a non-default base don't auto-close (GitHub
  semantics).

## [1.6.2] — 2026-07-23

### Fixed
- Post-merge fixes for the v1.6.0 performance overhaul, found by an adversarial
  review of the merged branch:
  - **Slim SSE frames wiped client task text (critical).** The `full: false`
    slim-projection flag was placed on the SSE *frame* envelope, but the client's
    `mergeTaskPayload` reads it on the *task* — so the "keep the omitted heavy
    fields" branch never fired and every task event wholesale-replaced the cached
    task, dropping `prompt`/`resultText`/`acceptanceCriteria` from board state
    (breaking filter-by-prompt and risking an empty-prompt round-trip on the next
    edit-save). The flag now rides the task, where the client reads it. The
    server-net test now asserts the flag's position instead of the frame's.
  - **Deleted cards could linger as ghosts.** A delete never advanced the board
    revision, so `GET /api/tasks?v=` answered 304 to a client that had missed the
    `deleted` SSE frame, leaving a card no refetch could clear. Deletes now bump
    the revision; regression test added.
  - **Deleted frames were dropped under SSE backpressure.** A congested client
    buffers frames last-write-wins by id and drops keyless ones; `deleted` frames
    carried no id key, so a delete during congestion was lost. They now key on the
    task id (a delete is terminal, so it overwrites any still-pending task frame,
    never the reverse).

## [1.6.1] — 2026-07-23

Release bookkeeping: the last *tagged* release is v1.1.0 (1.2–1.5.x were dated
in this changelog but never tagged), so this section formally also accounts for
#90 (release-integrity CI) — already described under [1.5.0] below.

### Fixed
- The Sensei no longer fires scheduled interval runs on an idle board. When
  nothing is queued/running/in review and there are no open errors or pending
  suggestions, the interval check is skipped silently (one explanatory log
  line per idle transition) instead of a "nothing to do — standing by" chat
  message — or a CLI error — every `intervalMin`. Event-driven triggers (new
  card, card finished, PR checks settled, chat) always run.
- `test/manager.test.js` now isolates `KFK_DATA_DIR` — it previously ran
  against the checkout's real `data/`, appending fake `merged PR of
  "undefined"` entries to `data/manager-log.jsonl` on every test run.

### Changed
- Full-scope performance & UX overhaul (measured against a seeded 120-card
  board; before/after numbers in the PR):
  - Rendering: the board no longer rebuilds all DOM on every SSE event. A
    keyed reconciler patches only changed cards (server-stamped per-task
    revision `v`, field-compare fallback), columns/groups persist across
    renders, and listeners are delegated. SSE task/deleted tails are
    rAF-coalesced (N events/frame → one render) and manager/attention
    refreshes are badge-only while their views are hidden.
  - Network: SSE task frames drop heavy text fields (~2.4 KB → ~0.6 KB per
    event) with 250 ms per-id coalescing and slow-client backpressure;
    `GET /api/tasks?v=<seq>` answers 304 when nothing changed;
    `GET /api/tasks/:id` returns one full task; text assets are gzip'd and
    images get day-immutable cache headers.
  - Server: task saves no longer rewrite settings.json (and vice versa),
    tasks.json is compact with `.bak` only at shutdown, transcript appends
    are batched, the auth token is mtime-cached, the manager activity log is
    parse-cached, stream entries are capped at 20 KB, and PR sweeps poll
    with bounded concurrency.
  - Perceived performance: skeleton columns + inline critical CSS on first
    paint, non-blocking webfonts, modulepreloaded module graph, optimistic
    card moves/edits/deletes with rollback toasts, FLIP card motion
    (prefers-reduced-motion aware), and a 120 ms-debounced filter with a
    cached search haystack.
  - CSS paint: full-viewport `mix-blend-mode` grain replaced by plain alpha,
    the running-card ink stroke now animates `transform` instead of
    `background-position`, and cards/transcript/log entries use
    `content-visibility: auto`.
  - Service worker: the app shell is one versioned, atomically-installed
    cache unit (stale-while-revalidate) — a partial fetch can no longer mix
    module versions; `/api/` stays live.
- Accessibility: drawer is a true modal (focus trap + `aria-modal`), toasts
  are live-announced, tabs/panels are wired, transcript and chat are
  `role="log"`, columns/cards carry region/list semantics with arrow-key
  navigation and roving tabindex, touch targets are 44 px, and the settings
  modal takes initial focus.

### Changed (structure)
- The frontend `public/app.js` (one ~2200-line script) is split into native ES
  modules under `public/js/` — `state`, `util`, `api`, `deps`, `markdown`,
  `board`, `drawer`, `modals`, `chips`, `manager`, `sse` — with `app.js` reduced
  to a small entry point. No bundler and no build step: `index.html` loads it as
  `<script type="module">` and Express serves the modules straight from disk, so
  the "frontend serves fresh from disk" rule still holds. Pure structure — no
  behavior change; shared mutable state (tasks/config/drawerId/mgrState) lives on
  one exported `state` object.

## [1.5.0] — 2026-07-22

### Added
- Opened the floor to contributors. The project moves from "open source, closed
  contribution" to genuinely open: bug fixes, focused features (issue-first),
  docs, and tests are all welcome, with a firm-but-warm in-scope / out-of-scope
  line that keeps the board single-user, local-first, one-dependency, and
  subscription-auth. `CONTRIBUTING.md`, the README's "Status & contributions"
  section, and the PR template were rewritten; a `feature_request.md` issue
  template and an `ISSUE_TEMPLATE/config.yml` (routing security reports to
  private advisories) were added; and `SECURITY.md` now states the external-PR
  CI reality accurately (fork-PR Actions run only after maintainer approval, in
  GitHub's sandbox, never touching a machine or real `data/`) and names the
  security-sensitive surfaces a PR must flag.
- Hands-off PR pipeline: the goal is card → PR → green → merged with no
  human in the loop. Failing checks on a clean PR now get an automatic fix
  before any verdict — the watcher resumes the card's own session with the
  failing-check names and instructions to pull the logs (`gh pr checks`,
  `gh run view --log-failed`), fix, and push (max 2 attempts per PR, refilled
  only by a new push so a flapping check can't hand out unlimited launches;
  no Sensei retry burned; explicitly told to stand down when the failure is
  CI infrastructure like billing/runner errors). While
  any PR's checks are still running the watcher re-polls every 60s instead
  of waiting out the full sweep interval, so a green PR merges about a
  minute after CI finishes rather than up to ten. Repos with no CI at all
  are stamped `noCi` after a 10-minute grace window — the Sensei may then
  merge on diff review alone instead of waiting forever for checks that
  will never report ("no CI" badge on the card). The Sensei is never
  invoked while a fixer is active in the card's worktree, so two agents
  can't collide on one branch.
- A ⏹ stop button next to the Sensei's "thinking…" pill kills the in-flight
  run (`POST /api/manager/stop`) — the escape hatch for a misclicked trigger.
  The cancelled run's output is discarded, any coalesced follow-up invocation
  is dropped, and the chat notes the stop. Tokens already spent are gone;
  the point is that no half-baked decision gets applied.
- Lost-internet handling: a card that dies on a connectivity error is
  requeued instead of failed (confirmed by a live DNS probe so a card whose
  own tests hit ECONNREFUSED still fails normally), auto flow pauses, and a
  📡 offline header chip shows until a 30s probe loop finds the connection
  back — then queued cards relaunch. The chip also reflects the browser's
  own offline state, and API toasts say "offline — check your connection"
  instead of a raw fetch error.

### Fixed
- The PR-loop test suite (`test/prwatch.loop.test.js`) no longer inherits the
  developer's global `commit.gpgsign` — its fixture repo forces
  `commit.gpgsign=false`, so an expired or missing local GPG key can't fail
  the setup `git commit` and take all six loop tests down with it (they were
  environment-dependent, never a code fault).
- `requeue_task` on a running or stopping card is now a success no-op
  instead of an `error: not requeueable (running)` — the card was mid-flight
  between the snapshot the Sensei acted on and this call, a stale-snapshot
  race, not an operational failure. Brings requeue into line with its
  siblings `run_task`, `approve_task`, and `merge_pr`, which already short-
  circuit the two transient states the same way (#94).
- The `release-check` CI guard no longer fails every single PR. It demanded a
  `## [X.Y.Z]` section matching `package.json` for any untagged version, which
  contradicts the repo convention of bumping the version on every change and
  accumulating entries under `## [Unreleased]` until the release card renames
  the section — so 100% of PRs went red on it and needed a human. Naming the
  section for the version is now what marks a release (and still triggers the
  full merged-PR reconciliation); an in-flight bump only has to describe
  itself under `## [Unreleased]`, with a clear failure when that section is
  empty or missing.
- A push to an existing PR now clears the stored check rollup instead of
  leaving results that never saw the new code — a follow-up or conflict fix
  could otherwise be merged on stale green checks, or rejected for failures
  it had just fixed. The card reads as "waiting for checks" until CI
  re-reports.
- Opened PRs are now actually reviewed for conflicts and CI: the PR watcher
  re-invokes the Sensei once a review card's checks settle (the finish-time
  review runs before CI has reported anything, and nothing ever handed the
  card back — green PRs sat unmerged until a human looked). Merge-conflict
  state is now tracked on the card too (`prChecks.conflicting`): the board
  badges ⚔ conflicts, the transcript notes it once (with a notification when
  auto-fix is off), and the Sensei sees it and refuses to merge a conflicting
  PR even when CI is green.
- The attention popup's Approve all / Reject all now cover permission-blocked
  cards, not just Sensei suggestions — a popup of only blocked cards used to
  make both buttons silent no-ops. Approve all bypass-&-re-runs the blocked
  cards after one batch confirm; Reject all acknowledges and dismisses them
  (new acknowledge-only `permissionBlocked: null` PATCH).
- Cards running at bypassPermissions no longer land in Review as
  "Blocked on permission" when a command merely matched an explicit deny
  rule in `.claude/settings.json` — at bypass there is no mode left to
  raise, so the old advice (and its Bypass & re-run button) looped forever.
  Deny-rule denials are now a transcript note; the blocked message at lower
  modes also explains that deny rules win at every mode.
- CI now fails a release PR whose changelog under-reports what shipped: a
  version bump must cite every non-dependabot PR merged since the previous
  tag (`scripts/check-release.js`). 1.1.0 first went out missing five PRs;
  this stops that recurring (#90).

## [1.1.0] — 2026-07-20

### Added
- A header 🔔 chip counts Sensei suggestions awaiting your verdict plus cards
  stopped on a permission block, and opens a "Needs your attention" popup
  with per-item and batch Approve/Reject and an Open-card shortcut. It
  auto-opens once on the 0→N transition and never nags after that. (#83)
- Blocked cards get a one-click "⚡ Bypass & re-run": it re-runs the card
  with `bypassPermissions` instead of making you raise the permission mode
  and re-launch by hand. This is a deliberate human override, so it isn't
  clamped by the manager's permission ceiling the way auto-picked modes are. (#87)
- When suggestions are being held by the hourly launch cap, the attention
  popup shows a notice with an "Approve-all now" path and a "Raise cap"
  control, instead of leaving them silently stuck. (#88)

### Changed
- The repos directory now auto-scans the common dev-folder conventions
  (`code`, `src`, `projects`, `Documents/Code`, …) and picks whichever holds
  the most git repos, falling back to `$HOME` — instead of defaulting to one
  person's `~/Documents/Code/Git`. It's configured by whoever runs the board,
  never baked in. (#82)
- Upgraded the one runtime dependency from Express 4 to Express 5. (#59)
- The README now opens with a dark-mode board screenshot that adapts to the
  reader's GitHub theme. (#80)

### Fixed
- Stale Sensei suggestions are now auto-pruned instead of piling up.
  Takes effect after the next board restart on servers already running;
  fresh installs get it immediately. (#81)

### Security
- Transient browser-verification screenshots and `.playwright-mcp/` output are
  gitignored, so a board screenshot — which can contain private card content —
  can never ride along in a PR. (#84)

### Chore
- CI: bumped `actions/checkout` to v7. (#58)

## [1.0.1] — 2026-07-20

### Added
- `test/server.integration.test.js` boots the real server as a child process
  to cover route-level regressions unit tests miss: validation coercions,
  the auth gate, and status-code contracts. `parseSchedule`/`scheduleDue`
  moved to `lib/schedule.js` so they're directly unit-testable. Every
  spawned server gets its own `KFK_DATA_DIR` (a fresh temp directory), an
  env override honored by `lib/store.js` and everything that derives its
  data paths from it, so the integration suite never touches this
  checkout's real `data/`.
- Split the parser smoke test into per-module suites under `test/` with
  decision-table coverage of the importer, deps, models, cooldown, prwatch,
  runner, errlog, auth, and skill install/status logic.
- CI now runs the suite on ubuntu-latest and macos-latest (matrix) and prints
  `node --test` coverage on every run (no threshold gate yet).
- Open-source contribution gating: CODEOWNERS, dependabot, contributor docs.
- Release tags + GitHub Releases published (v0.13.0–v1.0.0 backfilled), and
  required for future releases.

### Changed
- README: badge row (CI, latest release, MIT license), hero image slot, and a
  tighter positioning paragraph up top for people landing cold.
- The humanizer skill (MIT, vendored at `skills/humanizer/SKILL.md`) now ships
  with the board alongside ponytail: installs to `~/.claude/skills` at boot,
  pre-selects on new cards, and the kungfu-todo template tells agents to apply
  it to PR titles, PR descriptions, and result summaries.
- Mobile layout fixes: site manual overflow, masthead CTA wrap, app header under 360px.
- site: humanizer pass
- docs: humanizer audit — already clean (README.md, CONTRIBUTING.md, SECURITY.md, lib/skill.js template strings)
- site: accuracy pass on the manual/FAQ/llms.txt — dependency chains, group
  batching, and the Sensei's diff review/merge/follow-up/error-tracker
  powers were live since 0.12–0.14 but undocumented on kungfu-kanban.com.
- site: added `/compare` (honest comparison vs Vibe Kanban, Conductor, and
  Crystal/Nimbalyst) and `/docs` (linkable reference sections — import
  format, the Sensei's actions/autonomy, dependency/merge-gate semantics,
  groups & lanes), wired into nav, sitemap, and structured data.

## [1.0.0] — 2026-07-20

Kungfu Kanban hits 1.0: the board now runs its whole intended loop. 0.13.0
cleared a full quality audit — atomic state writes, safe restarts,
merge-gated dependency chains, hardened import/PR plumbing. 0.14.0 closed the
loop on the Sensei — it reviews the actual PR diff, merges green PRs within
its autonomy setting, and sends precise same-session follow-ups instead of
blind retries, with every PR gated by CI. 0.15.0 made batched work flow as
grouped lanes with one-click queueing and group-complete notifications. 1.0.0
declares the surfaces stable: the import format, the HTTP API, the on-disk
data files, and the generated skill.

## [0.15.0] — 2026-07-20

### Added
- Grouped cards now run one lane at a time: at most one card per group is
  in progress at once, an in-progress group drains before a fresh one
  starts, and a manual run still bypasses the lane when you need it now.
- A queue-group button on group headers launches every backlog card in
  that group with one click, instead of queuing them one by one.

### Changed
- A group now sends a single notification when it completes instead of one
  per card, and the Sensei prefers finishing an in-progress group over
  starting a new one and reviews a completed group's cards as a batch.

## [0.14.0] — 2026-07-20

### Added
- The Sensei now pulls the actual PR diff (`gh pr diff`, capped and truncated)
  into its review context for cards under review, instead of judging only
  the agent's self-report — the two serious flaws a human caught in the
  0.13.0 batch were invisible in the self-report and obvious in the diff.
- The Sensei can now merge a card's PR itself (`merge_pr`), gated the same way
  as its other powers: a one-click suggestion under `suggest`, held for
  approval under `semi`, done alone under `auto`. It only merges when the
  card is in review, its PR checks are all green (no failing, no pending, no
  unknown/absent checks, right base), and it skips with a note otherwise —
  closing the gap where approve-without-merge left a "done" card still
  blocking its dependents. The 0.13.0 batch stalled at 14 finished cards and
  0 merges for exactly this reason; the human no longer has to be the merge
  button.
- The Sensei can now `followup_task` a review card: resume its own agent
  session with precise feedback instead of always `reject_task`ing into a
  full fresh run. Reserved for small, specific flaws (name the file, name the
  fix); `reject_task` still handles approach-level failures that need a
  restart. `run_task` on an already-running/stopping card is now a no-op
  instead of an error, matching the other stale-snapshot races.
- Import frontmatter now takes `queue: true` (alias `autoqueue`) to auto-launch
  every card in the file on import, instead of dropping them in Backlog where
  nothing picks them up. Chained cards (`after:`/`sequential:`) park in Queued
  and cascade automatically as their prerequisites ship.
- Every PR now runs the test suite in CI, so a red run is machine-checkable
  before the Sensei ever considers merging it.

### Fixed
- PR-watch conflict fixer no longer spawns against an already-resolved PR: the
  sweep re-checks state/mergeable right before creating the fix card, and the
  fixer prompt itself re-verifies and bails as a no-op if the PR turns out
  merged, closed, or no-longer-conflicting by the time it starts.

## [0.13.0] — 2026-07-19

### Added
- Stuck cards are now surfaced with a hung-agent watchdog, so a card whose
  agent silently stops making progress gets flagged instead of sitting idle
  forever.
- The SSE connection now sends a heartbeat ping, so the board recovers
  cleanly from flaky wifi/sleep instead of silently going stale.
- Imported cards are grouped by their import batch, making large imports
  easier to scan.
- Cards held back by an unmet dependency now show their held-until-merge
  state, and the previously-silent 20-dependency cap is now surfaced
  instead of failing quietly.
- A node test harness now covers the import/markdown parsers, catching
  parser regressions before they ship.

### Changed
- Dependent cards now release only once their prerequisite's PR has actually
  merged, instead of as soon as the card closes.
- Card drag focus and selection now survive live board re-renders instead of
  resetting.
- iOS PWA safe-area insets and the home-screen icon got a polish pass.

### Fixed
- A model-fallback retry storm, double-started runners, and double-fired
  card spawns are fixed — cards no longer race or duplicate their own runs.
- Data file writes are now atomic (write-then-rename, with a safe backup
  ordering), so a crash mid-save can no longer leave the board file missing
  or corrupt.
- The write API and auth checks are hardened against edge cases, and the
  import markdown parser no longer chokes on malformed input.
- PR-watch base detection, merge-notification spam, and dead PR watches are
  fixed.
- The usage scan no longer blocks the UI while it runs.
- The manager log and imported-inbox no longer grow unbounded.
- Failed inbox imports are now visible and won't duplicate on retry.
- Fixed the transcript markdown renderer, drawer/modal state bugs, and
  Sensei actions repeating themselves against stale state.
- Worktree cards now sync local main before launching, and base-branch sync
  no longer refuses to fetch into the currently-checked-out branch.
- Server shutdown now stops running agents and flushes state cleanly before
  exiting.

## [0.12.0] — 2026-07-19

### Added — ponytail ships with the board
- The [ponytail](https://github.com/DietrichGebert/ponytail) skill (MIT,
  vendored at `skills/ponytail/SKILL.md`) now installs to `~/.claude/skills`
  automatically at boot alongside kungfu-todo — every board gets the
  lazy-senior-dev discipline without a separate plugin install. The ⚙ Settings
  skill row shows and repairs both skills.
- New cards pre-select the ponytail skill in the card modal (first `ponytail`
  or `*:ponytail` match; deselect per card as usual).
- Skill filter box in the card modal — type to filter the skill chips by name
  or description; selected chips always stay visible.

### Added — Sensei-built dependency chains
- The manager's `create_task`/`update_task` deps now accept exact card titles
  and ordinals — including cards created earlier in the same decision — not
  just ids, reusing the importer's resolver. Unresolvable entries surface as
  `⛓ unresolved dep` instead of dropping the chain, and the manager prompt now
  tells the Sensei to chain multi-card plans itself.

### Changed
- Columns now lay dependency chains out in run order (unmet-prerequisite depth,
  then priority); dependency badges get a filled wash so chain links read at a
  glance.
- site: the landing page tells the frugality story — a full-width "Frugal"
  feature cell, an FAQ entry on token usage, an llms.txt fact, and a manual
  note; benchmark numbers attributed to ponytail's own measurements.

## [0.11.0] — 2026-07-18

### Added — auto error tracker: every error and block, logged and Sensei-fixable
- The board now keeps a persistent error tracker (`data/errors.json`): every
  operational error or block is logged automatically as it happens —
  permission stops, PRs opened against the wrong base branch (branch-guard
  failures like `source-must-be-staging`), PR-flow commit/push/create
  failures, PR conflicts past auto-fix, launch failures, Sensei action
  errors, and subscription-limit cooldowns. Repeats bump a counter instead of
  piling up rows; entries auto-resolve when the thing they describe later
  succeeds (clean re-run, green PR, merge, cooldown reset).
- A red ⚠ chip in the header counts open entries; clicking it opens the
  tracker with per-entry ✓ resolve, links to the card/PR, and one button —
  "Ask the Sensei to fix these" — that hands the open list to the Sensei.
- The Sensei sees open entries in every run and gets two new actions:
  `resolve_error` (mark an entry handled) and `retarget_pr`, which moves an
  existing PR onto the right base branch via `gh pr edit --base` — so the
  recurring "card agent opened the PR against main, CI demands staging"
  failure is a one-ask fix instead of a manual `gh` incantation. Its orders
  are explicit: fix the operation (permissions, bases, re-runs), never the
  code — failing tests keep flowing through normal review/reject.
- New API: `GET /api/errors`, `POST /api/errors/:id/resolve`,
  `POST /api/errors/resolve-all`; a live `errors` SSE event keeps the chip
  honest without polling.

## [0.10.0] — 2026-07-18

### Added — landing-site SEO overhaul (phase 0)
- `site/` now ships the full indexation kit: `robots.txt`, `sitemap.xml`, and
  `llms.txt` (an answer-engine summary of the product), plus a keyword-bearing
  title tag, tightened meta description, canonical URL, Open Graph / Twitter
  cards backed by a generated 1200×630 `og.png`, and JSON-LD structured data
  (`WebSite`, `SoftwareApplication`, `FAQPage`).
- `site/vercel.json`: 308 redirect `www.` → apex (removes the duplicate host
  Google was seeing) and long-lived cache headers for static assets.
- The four-forms numerals render via a CSS pseudo-element so contrast checkers
  stop scoring the intentionally hollow fill as low-contrast text; the hero
  image loads with `fetchpriority="high"`.

### Added — web analytics on the public landing site
- The marketing site (`site/`) now loads PostHog to measure real visitor
  behaviour — pageviews, scroll, and clicks — via the public project key.
- The board app itself stays **telemetry-free**: no analytics SDK, no phone
  home. A fresh clone runs fully offline with nothing reporting anywhere.

## [0.9.0] — 2026-07-18

### Added — human bottlenecks bubble up (🖐 blocks N)
- When queued work is held behind a card awaiting a verdict, the board now
  says so out loud instead of leaving the reason buried in a transcript:
  review cards that block queued dependents wear a `🖐 blocks N` badge
  (dependents + the releasing action in the tooltip), the drawer lists what
  they hold up, and a notification fires — "your verdict is the bottleneck:
  merge its PR / approve / fix to release" — once per landing (a re-run that
  lands in review again renotifies; no re-ping every sweep).
- The Sensei's snapshot carries `blocksQueued` with orders to review
  critical-path cards FIRST, and to open its reply with exactly what the
  human must click when releasing needs them (e.g. merging a PR).

## [0.8.1] — 2026-07-18

### Fixed — ↑ update button actually updates a Homebrew-installed CLI
- `claude update` refuses to self-update a brew-managed install — it answers
  "To update, run: brew upgrade claude-code@latest", and the button just
  displayed that text. The endpoint now recognizes the instruction and runs
  the exact prescribed brew command itself (arg-array `execFile`, formula
  name shape-checked, brew probed at its standard install paths since
  launchd's PATH lacks it), then reports the new `claude --version`.

## [0.8.0] — 2026-07-18

### Added — board-wide default permission mode
- ⚙ Settings gains **Default card permissions**: the mode pre-filled on new
  cards and applied to imports/Sensei-created cards that don't set one
  (`settings.defaultPermissionMode`, still `acceptEdits` out of the box).
  The Sensei's permission ceiling keeps clamping only the modes the Sensei
  itself chooses — the human's board default applies unclamped.

### Fixed — worktree cards no longer permission-block on reading their own repo
- Worktree sessions live inside the worktree, so the parent repo's paths were
  out of bounds: even a `Read` of the main checkout permission-blocked a
  headless card ("the agent needed to run Read …WEB-PARITY.md"). Launches and
  resumes now pass `--add-dir <repo>`, whitelisting the parent repo — the
  most common source of false permission blocks disappears without raising
  any card's mode.

## [0.7.0] — 2026-07-18

### Added — CI surveillance for card PRs (no more silently red PRs)
- The PR watcher now pulls every open card PR's **check rollup** each sweep
  (plus one quick sweep ~2 min after a card opens/updates a PR, so fast
  failures like branch guards surface in minutes): pass/fail/pending counts,
  the failing check names, and the PR's actual base branch land on the card as
  `prChecks`. Transitions log to the card transcript and notify once — a red
  PR doesn't re-notify every sweep, and recovery ("all green") is noted.
- Cards can declare the intended PR base: `base: staging` in the import
  frontmatter (field `prBaseBranch`). The PR flow opens PRs against it, and
  the watcher flags **wrongBase** when an open PR drifts from it — the fix for
  "source-must-be-staging"-style branch guards rejecting PRs into main.
- The Sensei sees `prChecks`/`prBaseBranch` in its snapshot with hard
  guidance: never approve while checks are failing, pending, or wrongBase;
  failing tests → reject with the check names (the retry's push updates the
  same PR); wrong base → set `prBaseBranch` and flag the human to retarget
  (`gh pr edit --base`).
- UI: `CI ✕ n` (red, failing names in the tooltip), `CI wrong base`,
  `CI … n` (running), `CI ✓` (all green) badges on cards, and a CI summary
  line in the drawer. The kungfu-todo skill and ✨ Draft prompt teach `base:`
  and warn that a card isn't shipped until its PR is 100% green.

## [0.6.0] — 2026-07-18

### Added — first-class card dependencies (chains run in order, unattended)
- Cards can declare prerequisites (`deps`, an array of card ids). A queued card
  waits until every dep is **Done** (approved, PR merged, or dragged there),
  then launches automatically — queue a whole chain at once and it executes in
  order. Deleted/archived deps count as met so cleanups can't wedge the queue.
- Import format: `after: <card title>` per card (repeat the line for several;
  ordinals like `#2`, ids, and `previous` work too) and `sequential: true` in
  the frontmatter to chain the whole file. Unresolvable `after:` names land on
  the card as `depsUnresolved` for the Sensei to fix instead of vanishing.
  The kungfu-todo skill and ✨ Draft prompt now teach: **declare dependencies,
  never prose-guard them** — "stop if X hasn't merged" burns a run discovering
  the block; `after:` prevents the run entirely.
- Sensei: the snapshot shows each card's deps (with live statuses), and a new
  `requeue_task` action returns a stalled review card to Queued **without
  burning a retry** — the fix for dependency self-stops, paired with
  `update_task deps:[…]` so the card relaunches only when its prerequisite
  ships. Guidance in the manager prompt covers the whole pattern.
- UI: amber `⛓ after: …` badge while prerequisites are unmet (green `⛓ deps
  met` once satisfied, red for unresolved names), a "waits for" line in the
  drawer, and a "Runs after" chip picker in the card editor. Dependency cycles
  are rejected at the API (`400 dependency cycle`).

### Changed — queue discipline
- The queue now launches the highest-priority, oldest, dependency-ready card
  first (it used to be newest-first, ignoring priority), and a finished/shipped/
  deleted card immediately pumps the queue so freed dependents start without
  waiting for the next event. A minute-interval safety pump catches stragglers.

## [0.5.3] — 2026-07-18

### Fixed — mobile board layout + session-limit error spam
- **Stacked columns collapsed on phones.** At ≤700px the board switches from a
  five-column grid to a vertical `flex` stack, but the grid's `align-items:
  start` was never overridden — in column-flex that stops the columns from
  stretching, so empty columns (Backlog/Queued/Done) shrank to their header
  width and populated ones sized to their widest card. Added `align-items:
  stretch` to the mobile `.board` rule so every stacked column fills the width.
- **"Manager output unparsable" logged on every trigger.** When the Sensei's own
  `claude -p` run hit a subscription/session limit, the CLI returned
  `{is_error:true, api_error_status:429, result:"You've hit your session
  limit…"}` — and `manager.js` blindly `JSON.parse`d that human string as a
  decision, logging an error on every triggered invocation. It now inspects the
  wrapper: a limit error trips the board-wide cooldown (pausing auto-flow until
  reset, the same response the runner gives a limit-failed card) and logs a
  single clean "Paused —" note; other run errors log once; only genuinely
  malformed output is reported as unparsable.
- **Newer limit phrasing went undetected.** `cooldown.detect` didn't match the
  CLI's "You've hit your session limit · resets 11:30pm" wording (it keyed off
  "usage limit"/"limit reached"), so a card failing on that message would land
  in Review instead of requeueing behind the cooldown. The pattern now also
  matches "session limit" and "hit your … limit".

## [0.5.2] — 2026-07-17

### Changed — Settings moved into the header
- The ⚙ Settings button moved from the board toolbar up into the header status
  row, right beside the ◐ day/night toggle, and is now icon-only (the word
  "Settings" is dropped; the label lives in its `title`/`aria-label`). The two
  share one square icon-button style (`.icon-btn`) and no longer shrink when the
  header status row gets crowded. The toolbar keeps filter, parallel, New card,
  and Import.

## [0.5.1] — 2026-07-17

### Fixed — light-mode ("day dojo") audit pass
- **Belt colours on cream.** The light theme re-tuned three of the five belt
  ranks but left `--belt-todo` and `--belt-queued` at their night-dojo values,
  so the Backlog and Queued column rules (and belt dots) were near-invisible on
  paper — Queued measured 2.2:1, below the 3:1 minimum for UI marks. Both are
  now tuned for cream (`#6E6656` / `#7A6E52`) in `public/style.css`; the site
  stylesheet gained the matching `--belt-todo` (it already had queued).
- **Dark "ink slab" blocks that aren't agent output.** The Import FORMAT
  reference (`.fmt-example`) and the empty-board `$ claude` example
  (`.empty-prompt`) reused the always-dark agent-output slab, so they rendered
  as heavy black boxes on the cream page. In light mode they now sit on a paper
  surface with ink text, reading like inline code blocks. The drawer transcript
  keeps its dark slab — that one really is agent output.
- **Transcript text that used theme-flipping tokens.** In the (always-dark)
  drawer transcript, user echo lines (`.t-entry.user`) used `var(--accent-ink)`
  and markdown links used `var(--accent)`; in light mode both flipped to a dark
  red on near-black (~2.3:1 / ~3.0:1). They now hardcode the slab-safe coral
  like their sibling entry colours (~6.2:1 / ~4.7:1).
- **Faint form placeholders.** `input/textarea::placeholder` dropped to ~4.2:1
  on paper because of an `opacity: 0.8`; now `opacity: 1` (~6.7:1).
- **Invisible "you" chat bubble.** The Sensei chat user bubble carried only an
  8%-tint fill that vanished on cream; it now gets an accent right-edge, so it
  stays marked in both themes.
- **Barely-visible text selection.** `::selection` reused the 8% accent wash;
  a dedicated per-theme `--selection-bg` now gives a legible highlight on cream
  (app and site).

## [0.5.0] — 2026-07-17

### Added — no Mac sleep while cards run
- The board now keeps the Mac awake while agents are working: every agent
  process — running cards, Sensei reviews, ✨ draft runs — holds a
  `caffeinate -w <pid>` power assertion tied to its pid, so the machine can't
  idle-sleep (or spin down disks) mid-task and the assertion vanishes the
  moment the agent exits — even across a server restart. Toggle in ⚙ Settings
  ("keep Mac awake while cards run", on by default).
- The agent-free gaps are bridged by a timed assertion too: post-run finalize
  (PR push, notifications, the Sensei handoff) after the last card exits, and
  subscription cooldowns while cards sit queued — otherwise the reset timer
  can't fire on a sleeping Mac and the queue parks all night.
- The display still turns off as usual. Note a closed lid on battery still
  sleeps — macOS doesn't let userland override that.

## [0.4.2] — 2026-07-17

### Changed — marketing site replica no longer drifts
- The landing page's "live board replica" (`site/index.html`) is now generated
  from `site/board.data.json` by `site/build.js` (`npm run build:site`) instead
  of being hand-copied from the app's board. The generator emits the app's real
  card/column classes and **fails the build** if any of them stop existing in
  `public/style.css`, so the replica can't silently fall out of sync as the
  product evolves (docs/ui-ux-review.md §6). The site stays fully static — the
  script writes plain HTML that Vercel deploys as-is, no build step required.

## [0.4.1] — 2026-07-17

### Fixed — board update check
- ⬆ Update no longer fails with "no such ref was fetched" when the clone sits
  on a merged-and-deleted PR branch: the pull now names `origin main`
  explicitly instead of trusting the current branch's upstream.
- The update chip no longer advertises an *older* version (e.g. "v0.3.2
  available" on a v0.4.0 board): an update is offered only when origin/main's
  version is actually newer than the local one.
- Status line decluttered: "kungfu v0.4.1 · ● claude 2.1.212 ↑ update · ● gh"
  — the "on your subscription" filler moved into the tooltip and the CLI's
  parenthetical name is dropped.

### Added — the UI/UX review pass (docs/ui-ux-review.md, all sections)
- Every API call now has an error path: failures surface as toasts, the boot
  sequence shows "contacting the dojo…" and a real error + retry state instead
  of a blank page, and a ⚡ reconnecting chip appears whenever the live SSE
  feed drops (the board refetches when it returns).
- Keyboard-first accessibility: cards and skill chips are focusable and
  operable with Enter/Space, modals and the drawer have dialog semantics
  (role, aria-modal, labelled titles), Escape closes the topmost surface,
  focus is trapped inside open overlays and returned to the trigger on close,
  the tab bar is a real tablist with arrow-key navigation, and the app has a
  skip link. The priority square now carries screen-reader text (and P3 gets a
  distinct urgent ring).
- Phones are first-class: the board stacks to a single column below 700px, a
  "column" select in the drawer moves cards anywhere (drag-and-drop has no
  touch equivalent), quick actions and the theme toggle grew to touch-target
  size, header counts stay visible on small screens, and column heights use
  dvh so iOS Safari stops jumping.
- Board search: a ⌕ filter box in the toolbar matches title, prompt, repo
  path, model, agent, and skills.
- Styled confirm/alert dialogs replace every native confirm()/alert();
  approving a card (quick ✓, drawer, or drag-to-Done) now asks first, and
  destructive confirms are visually marked.
- Sign out button in Settings (shown when the token gate is active) plus a
  /logout route; the login page now honors the saved theme and the OS
  preference, shows a copyable token-generation command, and rate-limits
  wrong-token attempts with visible feedback.
- A minimal service worker makes "add to home screen" a real PWA: network-first
  (frontend still serves fresh from disk), cached shell only as an offline
  fallback, /api/ never intercepted.

### Fixed — the UI/UX review pass
- Unsaved Sensei-settings edits are no longer wiped by SSE refreshes mid-edit
  (dirty-check before repopulating the form).
- Transcript and chat streaming only auto-scroll when you're already at the
  bottom — scrolling up to read no longer teleports you back down.
- Import feedback errors render in the error color instead of success green.
- Closing the card modal (backdrop, Cancel, or Escape) with unsaved changes,
  discarding a drafted import, or closing the drawer with an unsaved prompt
  edit now asks before throwing your work away.
- Board rebuilds preserve column scroll positions and defer while a drag is in
  flight; the drag-over outline no longer flickers when crossing cards.
- Double-submit protection everywhere: quick actions, card save, import,
  suggestion approve/reject, Sensei chat (input disables while it thinks —
  each run is a paid call), follow-ups, and drawer actions disable in flight.
- The CLI/gh health line actually re-checks every 5 minutes, as its tooltip
  always claimed.
- The header's first count chip is labeled "Backlog + Queued" — what it
  actually shows.
- Default working directory and repos directory can now be cleared from
  Settings (empty field = back to defaults).
- Context % is computed against a named 200k window constant on card and
  drawer instead of a magic /2000.
- Activity-log timestamps include the date when not from today; cards and the
  drawer show created/updated relative times; the drawer's cwd badge reveals
  the full path on hover; the copied-resume badge no longer turns into a wall
  of text.
- Theme: first visit follows the OS color scheme, the toggle exposes
  aria-pressed, and the theme-color meta follows the active theme.
- Safety-critical permission copy (dontAsk/bypassPermissions) is inline text
  in the card editor and Sensei settings, not just a tooltip; worktree/PR
  behavior got inline hints too.
- The Manager tab is now "Sensei" everywhere — one name for one agent.

## [0.3.2] — 2026-07-17

### Fixed
- App icons and favicons regenerated from the transparent logo — no more white
  box around the robot in browser tabs and bookmarks. Home-screen tiles
  (apple/ms icons) get the app's dark background instead, since iOS renders
  transparency as black.

### Changed
- The board leads with the auto path: ⇪ Import is the primary toolbar button
  (＋ New card is the ghost fallback), the empty state shows the terminal
  prompt that creates cards ("create a kungfu todo for …") with Import/draft
  as the main button and hand-writing as the fallback, and the import modal's
  footnote mentions you can skip it entirely from any Claude Code session.

## [0.3.1] — 2026-07-17

### Fixed
- A permission-blocked card can no longer be misread as a subscription or model
  outage. Its error embeds the denied command, so a benign block on a command
  whose text contains a phrase like "rate limit" (or a model name) previously
  false-tripped the board-wide cooldown / model-fallback and requeued the card —
  an indefinite freeze. Blocked runs now bypass both detectors entirely.
- The Sensei reliably sees a block (a snapshot flag, not just error-text
  matching) and won't spend a retry re-hitting the same wall; the block also
  leads the card's error even when the run additionally reported an error.
- The blocked transcript note no longer renders a doubled ⛔.

### Changed
- Landing page leans into full-auto: the four forms are now say-it → Sensei
  routes → dojo runs itself → PRs arrive shipped, and the hero + import copy
  no longer read like you write and route cards by hand.

## [0.3.0] — 2026-07-17

### Added
- The kungfu-todo skill installs itself: every server start writes/refreshes
  `~/.claude/skills/kungfu-todo/` with the clone's real paths and port, so any
  Claude Code session can "create a kungfu todo" with zero setup. The ⚙ Settings
  Install/Update button remains as a manual repair hatch.

### Changed
- Landing page and README sell the skill properly (its own feature cell) and
  drop the manual `cp` install instructions.

## [0.2.9] — 2026-07-17

### Fixed
- Cards no longer sit in a silent, subscription-burning approval loop. When a
  headless run ends blocked on a tool permission — a Bash command that must
  leave the sandbox, a deny rule, or a mode that won't auto-approve Bash — the
  CLI reports it as `permission_denials` while still exiting "success". The
  board now reads that field, marks the card failed-in-review with the real
  remedy, and no longer lets the agent's "please approve" message masquerade as
  a finished result. A natural-language "yes" can't grant a headless permission,
  so the note points at the actual levers: raise the card's mode or add an
  allow-rule.
- Landing page UX pass: anchor links no longer scroll chapters under the sticky
  masthead; long inline commands wrap on phones instead of pushing the page
  sideways; the TOC scrolls on short viewports; the theme toggle announces its
  state (`aria-pressed`) and updates the browser theme-color; added a skip link.

### Added
- Permissions is a live select in the card drawer now (alongside model and
  effort), so a blocked card can be raised and re-run without opening the editor.
- Landing page: scroll tracking for the manual — the TOC highlights the chapter
  you're reading, and a vermillion progress stroke under the masthead shows how
  far down the page you are.

### Changed
- README: launchd section uses modern bootstrap/bootout/kickstart commands and
  documents the "Load failed: 5" already-loaded gotcha
- README troubleshooting covers a card stuck asking for approval

## [0.2.8] — 2026-07-17

### Fixed
- PR base selection asks the actual remote (`ls-remote`) instead of trusting
  local remote-tracking refs, which go stale when a pushed branch is later
  deleted on GitHub; falls back to gh's authoritative default branch, with a
  final retry against it if GitHub still rejects the base

## [0.2.7] — 2026-07-17

### Fixed
- Import-modal housekeeping: one operation at a time (draft/refine/issues
  disable each other), the active button becomes ✕ cancel, cancelling kills
  the server-side claude process (no wasted usage), closing the modal aborts
  in-flight work, and 🔍 explore refuses to start without a repo selected

## [0.2.6] — 2026-07-17

### Changed
- Settings shows the board version in its title, and the usage panel moved to
  the top of the modal with the budget field beside it
- With a budget set, a colored "left (5h)" stat leads the panel and the
  ⛽ header chip shows remaining tokens ("5h 1.2M left") instead of a bare %

## [0.2.5] — 2026-07-17

### Fixed
- PR base selection: if the main checkout sits on a local-only branch, the PR
  bases on origin's default branch instead (GitHub rejects unpushed bases);
  the ahead-check now compares against origin too
- `gh pr create` retries once after a beat when GitHub hasn't indexed the
  just-pushed branch yet
- `prUrl` is PATCHable as a repair hatch for manually-opened PRs

## [0.2.4] — 2026-07-17

### Fixed
- Hook detection also catches "command not found" failures (e.g. a pre-push
  tsc/typecheck in a bare worktree), so the --no-verify fallback fires there too

## [0.2.3] — 2026-07-17

### Fixed
- PR flow survives repos with husky/lint-staged hooks: hooks can't run in a
  bare worktree (no node_modules), so hook-machinery failures retry the
  commit/push with --no-verify and note it in the transcript — real git
  errors still fail loudly
- The resume command now copies `cd "<run dir>" && claude -r <id>` — sessions
  are per-directory, so the bare command failed from anywhere else (worktree
  runs record their actual run directory)

## [0.2.2] — 2026-07-17

### Fixed
- SHIPPED seals no longer flicker: the stamp animation plays once per card
  instead of replaying on every board rebuild, and running-card telemetry
  broadcasts are throttled to one per 2s per task

## [0.2.1] — 2026-07-17

### Fixed
- The usage breakdown in ⚙ Settings is a proper stat panel (big numbers,
  labels, model badges, budget bar) instead of a run-on sentence

## [0.2.0] — 2026-07-17

The public launch. Everything after the SaaS-edition delete, in one line each:

### Added
- Repo cards → real PRs via local worktrees + `gh` (no PAT, no sandbox)
- PR watch: merged PRs stamp their card Done; conflicted PRs spawn auto-fix
  cards that merge main in the original worktree and push (max 2 tries)
- ⇉ Merge PR / Close PR from the card drawer
- The Sensei: LLM manager with autonomy ladder, triggers, guardrails
- Markdown import: `##` sections or checklists → cards; `data/inbox/` watch
  folder; ✨ AI drafting with 🔍 repo exploration and ↻ refinement; live parse
  preview with duplicate guard; ⇣ GitHub-issues import with `Fixes #N` PRs
- `kungfu-todo` Claude Code skill, generated + installable from ⚙ Settings
- Follow-up prompts: resume a card's session with new instructions in place
- Scheduled cards (`6h` intervals / daily `14:30`, sleep-safe catch-up)
- Auto-archive of old Done cards to `data/archive.jsonl`
- Subscription cooldown (requeue + pause + countdown chip) and model fallback
  ladder (fable → opus → sonnet → haiku) with ⬇ chip
- ⛽ rolling 5-hour usage meter from local session logs, optional budget %
- Live per-card telemetry: output tokens + session context (ctx %)
- Per-column quick actions (▶ run · ⏸ unqueue · ✓ approve · ✕ delete)
- Editable prompt ("The work") and model/effort selects in the drawer;
  click-to-copy resume command
- Notifications: macOS + ntfy push with PR tap-through; 🔔 test button
- Token gate + Tailscale remote access; PWA install on phones
- System status line (CLI/gh health), one-click `claude update`, and
  board self-update against origin
- INK & TAPE design system: night/day dojo, belts, seals, antenna

### Changed
- Single edition: the web/SaaS variant is gone; local-first, subscription-only

## [0.1.0] — 2026-07-16

Original two-edition repo: hosted SaaS prototype (Next.js/Stripe/Clerk/Neon)
plus the local Claude-Code-CLI edition that became the whole product.
