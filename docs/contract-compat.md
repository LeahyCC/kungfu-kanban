# Contract compatibility

Each new version of a contract is compared with the version before it, and the
answer is stored on the version. Code: `lib/compat.js` (the checker) and
`lib/contracts.js` (the store).

## 1. Normalisation

Before a contract is size-checked, hashed or written, the store:

- strips one leading UTF-8 BOM (`﻿`)
- turns every `\r\n` and every lone `\r` into `\n`

Nothing else changes (trailing spaces stay). `sha256` and `bytes` describe the
normalised text, and that is the text served back. Publishing text that differs
from the latest version only by line endings or a BOM returns
`{ created: false }` and the existing version.

## 2. Rules

The checker compares the previous version's text with the new one, both
normalised. Fixed rules, no model call: the same two texts always give the same
answer.

| Contract is | Compatible (`breaking: false`) | Breaking (`breaking: true`) |
|---|---|---|
| JSON: both versions parse and the top level of each is an object or array | keys were only added; an array only gained items at the end | a key was removed, a value changed type, a scalar changed value, an array lost or reordered items |
| JSON before, not JSON now: the previous version parsed as an object or array, the new one does not parse | | always breaking |
| any other text | lines were only added: after trimming trailing whitespace and ignoring blank lines, the old lines are still all there in the same order | any old line removed or edited |
| anything the checker cannot decide, or an internal error | | breaking |

JSON key order and formatting never matter. Arrays are compared by position, so
an item inserted before the end counts as reordering. Leading whitespace on a
text line is part of the line. A top-level JSON scalar (`"x"`, `42`) is checked
as text.

`reason` is one plain line of at most 200 characters, fit to show a person. It
names the first offending thing, or says what was added:

- ``removed key `user.email` ``
- ``line 12 was removed or changed: `GET /api/tasks returns { tasks }` `` (the quoted line is cut at 60 characters)
- ``only added keys: `user.phone` ``
- `only added 3 lines`

Treat `reason` as display text only. Decide with `breaking`.

## 3. Data shapes

### `compat` on a version

Version metadata is `{ name, version, sha256, taskId, publishedAt, ext, bytes, compat }`.
`compat` is `null` on version 1 and an object on every later version:

```json
{ "breaking": true, "reason": "removed key `user.email`" }
```

A version 2 or later stored by an older board, with no `compat` field, reads
back as:

```json
{ "breaking": true, "reason": "published before compatibility checks" }
```

`POST /api/contracts` returns `{ contract, created }`, and `contract` carries
`compat`.

### An entry in `GET /api/contracts`

The latest version's metadata plus `lastBreaking`: the highest version number of
that name whose `compat.breaking` is true, or `0` when none is. Legacy versions
with no `compat` count as breaking.

```json
{
  "contracts": [
    {
      "name": "api-shape",
      "version": 4,
      "sha256": "9f2c…",
      "taskId": "k7Qx2a",
      "publishedAt": "2026-11-27T09:14:03.120Z",
      "ext": "md",
      "bytes": 1832,
      "compat": { "breaking": false, "reason": "only added 2 lines" },
      "lastBreaking": 3
    }
  ]
}
```

### `versions` in `GET /api/contracts/:name`

`GET /api/contracts/:name` and `GET /api/contracts/:name/:version` return
`{ contract, content, versions }`. `versions` lists every version of the name,
oldest first, whichever version was asked for:

```json
{
  "versions": [
    { "version": 1, "sha256": "1a0b…", "publishedAt": "2026-11-20T08:00:00.000Z", "compat": null },
    { "version": 2, "sha256": "77de…", "publishedAt": "2026-11-21T08:00:00.000Z", "compat": { "breaking": false, "reason": "only added 1 line" } },
    { "version": 3, "sha256": "c4e1…", "publishedAt": "2026-11-24T08:00:00.000Z", "compat": { "breaking": true, "reason": "line 4 was removed or changed: `GET /a`" } },
    { "version": 4, "sha256": "9f2c…", "publishedAt": "2026-11-27T09:14:03.120Z", "compat": { "breaking": false, "reason": "only added 2 lines" } }
  ]
}
```

## 4. Is a card behind?

Take one entry `used = { name, version }` from a card's `contractsUsed` and the
`GET /api/contracts` entry for the same name:

- the card is **behind** when `used.version < entry.version`
- the change is **breaking for it** when `used.version < entry.lastBreaking`

With the entry above, a card built against v2 is behind and broken (v3 broke
it). A card built against v3 is behind but not broken (v4 only added lines).

## 5. Marking a version not breaking

The rules above are strict on purpose, so rewording one line counts as breaking.
A person can mark one version as compatible with the version before it, and undo
that. The checker's stored `compat` is never overwritten.

The mark is stored on the version's metadata in `data/contracts/index.json`,
beside `compat`:

```json
{ "compatOverride": { "breaking": false, "at": "2026-11-28T09:14:03.120Z" } }
```

Only an object whose `breaking` is exactly `false` counts. Anything else in the
field is ignored, and version 1 never reads it. While it counts, every response
that carries the version's `compat` reads:

```json
{ "breaking": false, "reason": "marked not breaking by hand", "manual": true }
```

`manual` is only present on a hand marked version. `lastBreaking` skips that
version, so it drops to the highest version that is still breaking. The raw
`compatOverride` field is not served.

| Route | Does |
|---|---|
| `PUT /api/contracts/:name/:version/compat` with `{ "breaking": false }` | marks the version |
| `DELETE /api/contracts/:name/:version/compat` | removes the mark; with no mark it changes nothing |

Both answer `{ contract }`. A change sends the `{ type: 'contracts' }` event, so
open boards re-read.

| Error | When |
|---|---|
| `400` | any other `PUT` body, version 1 on `PUT`, or an invalid name or version |
| `404` | unknown name or version |
| `409` | `PUT` on a version that is not marked breaking right now |

---

See [contracts.md](contracts.md) for how contracts are published, stored and used.
