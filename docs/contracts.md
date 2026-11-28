# Contracts

A contract is a named, versioned text file that one card publishes so other cards
can build against it. For example, one card publishes `api-shape`:

1. A second card says `uses: api-shape`. It waits in Queued until that contract exists.
2. When it launches, it gets the text of one exact version, and the card records which one.
3. If a newer version is published later, the card is flagged as behind.

Cards publish from their worktree (see [Publishing from a card](#publishing-from-a-card)).
The HTTP API stores and serves the versions, and the [Contracts tab](#the-contracts-tab)
shows them. Content is any text, up to 1 MB, with no NUL bytes. Files live in
`data/contracts/<name>/<version>.<ext>` and the metadata in `data/contracts/index.json`.

Content is stored with LF line endings and no leading byte order mark (BOM). So a
change of line endings alone is not a new version. A version stored by an older
board is served as it was saved.

A version's metadata is
`{ name, version, sha256, taskId, publishedAt, ext, bytes, compat }`. `sha256` and
`bytes` describe the stored text. `compat` is `null` on version 1. On later
versions it is `{ breaking, reason }` (see [When a contract changes](#when-a-contract-changes)).
`version` starts at 1 and goes up by one each time a name gets new content.
Publishing the same content as the latest version changes nothing and returns
that version. `name` must match `^[a-z0-9][a-z0-9._-]{0,63}$` (no `..`, no trailing
`.`, no Windows device names like `con`), and `ext` (default `txt`) must match `^[a-z0-9]{1,10}$`.

| Request | Response |
|---|---|
| `POST /api/contracts` `{ name, content, ext?, taskId? }` | `{ contract, created }`. `contract` includes `compat`. `created` is `false` when the content matched the latest version |
| `GET /api/contracts` | `{ contracts: [...] }`: the latest metadata per name plus `lastBreaking`, no content. `lastBreaking` is the highest version that was breaking, or `0` |
| `GET /api/contracts/:name` | `{ contract, content, versions }` for the latest version |
| `GET /api/contracts/:name/:version` | `{ contract, content, versions }` for that version |

`versions` lists every version of the name, oldest first, as
`{ version, sha256, publishedAt, compat }`.

Invalid input gets a `400` and an unknown name or version a `404`, both as `{ error }`.
Like the rest of `/api`, these routes sit behind the token gate.

## Publishing from a card

A worktree card declares the files it will write with a repeatable `publishes`
line in its card header:

```markdown
## Define the API shape
worktree: true
publishes: api-shape docs/api-shape.md
publishes: error-codes docs/errors.json
```

The task stores them as `publishes: [{ name, path }]`; the same shape is accepted
by `POST /api/tasks` and `PATCH /api/tasks/:id`. `name` follows the contract name
rule above. `path` is relative to the repo root: no absolute paths, no `..`
segment, no `:`. A bad line in an import is skipped and logged to the error
tracker as an import warning; a bad value over the API is a `400`.

The agent's prompt gets one line naming the file(s). When the card finishes
cleanly (no error, not stopped), the board reads each path from the card's
worktree and publishes it as that contract, with `taskId` set to the card and the
file's extension as `ext` (`txt` if it has none or an invalid one). A path that
resolves outside the worktree, including through a symlink, is refused. A missing
file or a rejected one (binary, over 1 MB) never fails the card: it becomes a note
in the card's transcript and an error-tracker entry of kind `publish`.

Each new version is recorded on the card as `task.published`, a list of
`{ name, version, sha256, publishedAt }`. Publishing content identical to the
latest version records nothing.

`POST /api/tasks/:id/publish` does the same on demand for a card in review or
done whose worktree still exists, and returns `{ published, unchanged, problems }`.
It answers `404` when the worktree is gone, `409` when the card is not in review
or done, and `400` when the card is not a worktree card or declares no `publishes`.

## Waiting on a contract

A card can wait for a contract instead of a card, with a repeatable `uses` line:

```markdown
## Build the client
uses: api-shape          # any version
uses: error-codes@2      # exactly version 2
```

The task stores them as `uses: [{ name, version }]`, with `version` null when
not pinned. `POST /api/tasks` and `PATCH /api/tasks/:id` accept the same list,
or strings like `"api-shape@2"`; a bad entry is a `400`. A bad import line is
skipped with an import warning, like a bad `publishes` line.

A queued card launches once every `after:` prerequisite is done **and** every
`uses` entry exists: any version of the name, or the pinned version. This is
weaker than `after:`: it means the contract was published, not that the
publishing card's code merged. Every new contract version (finish-time publish,
`POST /api/tasks/:id/publish`, `POST /api/contracts`) starts waiting cards right
away. Contracts are never deleted, so a met entry stays met. The card shows
`⛓ uses: <name>` while it waits, and its drawer says what it waits for.

When the card launches, each `uses` entry is resolved: unpinned means the latest
version at that moment, `@N` means exactly version N even if newer ones exist.
The agent's prompt then carries the full text of every contract, fenced, under a
header such as ``Contract `api` v1 (sha256 …), built against this exact version``.
The card records what it got as `contractsUsed: [{ name, version, sha256 }]` and
shows one `built against api v1` chip per entry (the sha is in its tooltip).
A re-run, or a follow-up that resumes the session, resolves again and records
again, so the field always describes the latest launch. If a contract cannot be
read at launch the card goes to Review with a `Failed to launch` error instead
of running without it.

## When a contract changes

Say a card was built against `api` v1, and then v2 and v3 are published. The card
is now behind. Whether it needs a rebuild depends on what changed.

Each new version is compared with the one before it:

| Verdict | In short |
|---|---|
| Compatible | Things were only added (JSON keys, items at the end of a JSON array, lines of text), or only formatting changed |
| Breaking | Something old was removed or changed, JSON stopped parsing, or the board cannot tell |

A version after the first with no stored verdict counts as breaking.
[Contract compatibility](contract-compat.md) has the full rules.

A card is behind when a contract in its `contractsUsed` has a newer version. The
change is breaking for that card when any version newer than its own was
breaking, even if the latest one is compatible. A card that pins the name in
`uses` (such as `api@1`) is never marked breaking, because a rebuild would get the
same version.

Here is what a card built against `api` v1 shows once v3 is out:

| Where | Breaking | Compatible | Pinned |
|---|---|---|---|
| Tile badge | red `⚠ api v1, v3 is out` | plain `api v3 is out` | plain `api v3 is out` |
| Drawer chip | `built against api v1, v3 is out` | `built against api v1, v3 is out (compatible)` | `built against api v1, v3 is out (pinned)` |

The tile badge only shows on cards that have not shipped. A card has shipped when
it is Done and is not waiting for its PR to merge. The drawer chip shows on every
card. The tooltip on a badge, or on a chip that is behind, says whether a rebuild
is needed. On an up to date chip, the tooltip shows the sha instead.

When a breaking version is published, each unshipped card it breaks gets a note
in its transcript:

> contract api v3 is out and breaks v1, which this card was built against. Re-run it or send a follow-up to rebuild.

The board also sends one [notification](notifications.md) that names all those
cards, with a title such as `Contract api v3 breaks 2 cards`. Queued cards get no
note and are not named, because they pick their versions again when they launch.
A compatible version sends nothing.

To bring a card up to date, re-run it or send a follow-up that resumes its
session. The board picks the versions again, puts their text in the prompt and
records them in `contractsUsed`, which clears the flags. A pinned entry stays on
its pinned version. Nothing about being behind is saved on the card:
`lib/stale.js` and its browser copy `public/js/stale.js` work it out each time.

## The Contracts tab

**Contracts** sits next to Archive in the header (palette command *Go to Contracts*,
hotkey `4`). It lists one row per contract name: the name, its latest version, the
first 8 characters of the sha, the publishing card's title (click it to open that
card's drawer; a card that has since been removed shows "(card removed)", and a
contract posted straight to the API shows "API") and when it was published.
Click a row to read the latest content in a read-only block, and use the version
picker to read an older one. Content is always shown as plain text, never parsed
as HTML or markdown.

The picker lists the newest version first, with labels like these:

```
v3 (latest) · breaking
v2 · compatible
v1
```

A line above the content gives the verdict for the version you picked. It reads
`Breaking change from v2: <reason>` or `Compatible with v1: <reason>`. Version 1
has no verdict in the picker and no line. If a read returns no `versions`, the
picker shows only version numbers, with `(latest)` on the newest.

A card that published something carries a badge on its tile for the newest
version of each contract (`api v2`), and its drawer lists every version it
published. Publishing sends the server's SSE frame `{ type: 'contracts' }` (also
sent when a version is posted to `POST /api/contracts`), so an open Contracts tab
refreshes on its own.

---

[Back to the docs index](README.md)
