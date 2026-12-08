# Cards

## Card fields

| Field               | Maps to                      | Notes                                                                                                     |
| ------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| Title               | —                            | shown on the card, PR title, notification text                                                            |
| Prompt              | the `claude -p` prompt       | what the agent should do                                                                                  |
| Working directory   | process `cwd`                | repo dropdown (scans the ⚙ Settings repos directory for git repos) or any path                            |
| Model               | `--model`                    | default / fable / opus / sonnet / haiku                                                                   |
| Effort              | `--effort`                   | default / low / medium / high / xhigh / max                                                               |
| Permissions         | `--permission-mode`          | `acceptEdits` (default), `auto`, `plan`, `dontAsk`, `bypassPermissions`. Coding cards want `auto`, see [Permissions](#permissions) |
| Agent               | `--agent`                    | your custom agents from `~/.claude/agents/*.md`                                                           |
| Git worktree        | `--worktree kanban-<id>`     | isolates the run on its own branch                                                                        |
| Open PR when done   | post-run `gh pr create`      | requires worktree; see below                                                                              |
| Load MCP connectors | drops `--strict-mcp-config`  | off by default, so a run loads none. See [MCP connectors](#mcp-connectors)                                |
| Priority            | sort order (0–3)             | 2+ shows the vermillion square                                                                            |
| Acceptance criteria | review rubric                | what you (or the Sensei, when enabled) judge the finished card against                                    |
| Repeat              | schedule (interval or daily) | `6h` every 6 hours, `14:30` daily — see [Scheduled cards](#scheduled-cards)                               |
| Skills              | injected into the prompt     | pick from installed skills, or **✦ auto-select** to let the agent choose                                  |

## Permissions

A card runs headless, so nobody is there to approve a command. In `acceptEdits`,
the default, the agent can edit files but the first shell command it needs
(`npm test`, `uv sync`, `pytest`) stops the run. The card lands in Review marked
`permissionBlocked`, and the run is spent.

For coding cards pick `auto`: a safety check approves ordinary commands. Set it
per card, or once in ⚙ Settings as **Default permissions**. An import warns in the
error tracker about each worktree card that would run in `acceptEdits` without
naming a mode itself. `bypassPermissions` skips every check; it is never the
default, see [Security](security-notes.md).

## Over the API

`POST /api/tasks` and `PATCH /api/tasks/:id` take the field names a card has in
`GET /api/tasks`: `permissionMode`, `acceptanceCriteria`, `openPr`. The import
file's short forms (`permissions`, `pr`, `repo`) are not API fields. An unknown
field is a `400` that names it, with the right name when it is a known short form:

```json
{ "error": "unknown field: permissions (did you mean permissionMode?)", "unknown": ["permissions"] }
```

A card that is stopping answers `409` to edits and to run until its process has
exited and it reaches Review. A body that is not valid JSON is a `400` with a JSON
`error`, as is every other `/api` error. In JSON a Windows path needs each
backslash doubled.

## MCP connectors

A card runs without your MCP connectors (Slack, Linear, Figma and the rest).
The board passes `--strict-mcp-config` to every card run and every follow-up,
the same flag the Sensei uses.

Connectors come from your own Claude config, not from the repo, and a coding
card almost never calls one. Loading them is not free. On a machine with 65
configured, each card paid 16,400 tokens of context on every turn and about two
seconds at start, a quarter of what the card started with.

When a card does need one, tick **Load MCP connectors** on the card, or write
`mcp: true` in an import file. The card then loads everything, as it did
before 1.34.0. Its tile shows `MCP`.

Built-in tools, skills and `gh` are not connectors and are not affected.

## Skills & agents discovery

Auto-discovered at load, no config:

- Personal skills: `~/.claude/skills/*/SKILL.md`
- Plugin skills: every enabled plugin in `~/.claude/plugins/installed_plugins.json`
  (their `skills/` and `workflow-skills/` dirs), namespaced `plugin:skill`
- Agents: `~/.claude/agents/*.md`

## Dependencies

Give a card a `deps` list — other card ids it must wait for — and it stays in
**Backlog** until every dependency is Done (approved or its PR merged); the
runner then launches it automatically. Columns lay chains out in run order and
dependency badges show unmet-prerequisite depth. The Sensei can chain a
multi-card plan itself: `create_task`/`update_task` accept exact card titles
and ordinals (including cards created earlier in the same batch), not just
ids, reusing the importer's title resolver — unresolvable entries surface as
`⛓ unresolved dep` instead of silently dropping the chain. Import markdown sets
the same thing with the `after` key (see [Importing cards](importing.md)).

## Scheduled cards

Give a card a **Repeat** value in the editor to run it on a schedule:

- `6h` (or `6`) — every 6 hours (fractional hours like `0.5h` are allowed)
- `14:30` — daily at 14:30 (24-hour local time)

The server checks once a minute. When a card is due, it's **cloned into a fresh
one-shot card** (with no schedule of its own) that's launched via the normal
runner — so clones respect the **parallel** (maxConcurrent) queue and flow
Backlog → Running → Review → Done like any other card. The scheduled card itself
stays in **Backlog** carrying a `⏱` badge and never moves columns on its own;
drag it elsewhere and it stops firing until it's back in Backlog. Clear the
Repeat field to turn scheduling off.

## Standing conventions in every card prompt

`lib/runner.js` appends these to each card's prompt (after the card's own text):

- **UI verification**: UI changes must be proven in a real headless browser
  (`npx playwright`), not code review alone.
- **Foreground commands**: builds and tests run in the foreground with a
  600000 ms timeout. Nothing is left running in the background, since the
  session ends when the turn does. A command that can't finish in 10 minutes
  is not run and is reported instead.
- **Servers you start** (worktree cards only): stop a dev server the ordinary
  way, or leave it and say so, because the board stops whatever is still
  running in the worktree when the run ends. Agents are told not to look
  processes up by name, port or command line to kill them: the card's
  permission mode refuses that and the card ends blocked.
- **Published files**: a worktree card with `publishes` is told which file(s) it
  must write and that the board publishes them as contracts when it finishes.
- **No python on Windows**: on Windows, the board checks once (`where.exe`,
  never running python) for a real interpreter outside `WindowsApps`. If none
  is found it adds a line telling agents not to call `python` or `python3`.

---

[Back to the docs index](README.md)
