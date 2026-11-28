# Merge gate

The board will not merge a card's PR when the card was built against a contract
that has since had a breaking change.

## 1. The rule

A card was built against `api` v1:

| Published since | Merge from the board |
|---|---|
| v2, compatible | allowed |
| v2, compatible, then v3, breaking | blocked |
| v3 is breaking, but the card pins `api@1` in `uses` | never blocked |

The check reads the card's `contractsUsed`. A card with none is never blocked.
If it has some and the contracts index cannot be read, it is blocked.

The board's merge button and the Sensei's `merge_pr` both run this check.
Closing a PR is never blocked. Code: `mergeCheck` in `lib/stale.js`.

## 2. A blocked merge

`POST /api/tasks/:id/pr` with `{ "action": "merge" }` answers `409` and does not
call `gh`:

```json
{
  "error": "Cannot merge: built against api v1, v3 is out and breaks it. Rebuild the card first.",
  "code": "stale-contract",
  "stale": [{ "name": "api", "builtVersion": 1, "latestVersion": 3, "breaking": true, "pinned": false }]
}
```

| Field | Meaning |
|---|---|
| `error` | one sentence to show a person |
| `code` | always `stale-contract` for this gate. Use it to tell this `409` apart |
| `stale` | only the contracts that block the merge. **It is empty when the index could not be read** |
| `stale[].name` | contract name |
| `stale[].builtVersion` | version the card was built against |
| `stale[].latestVersion` | newest version. It can be later than the one that broke |
| `stale[].breaking` | always `true` here |
| `stale[].pinned` | always `false` here |

When the index could not be read, `error` is
`Cannot merge: the contracts index could not be read, so this card cannot be checked.`

## 3. Rebuild

`POST /api/tasks/:id/rebuild`, no body. It resumes the card's session with a
follow-up that says which contracts changed and why, and asks the agent to
update the same branch and PR. The resumed run gets the current contract text.

| Status | Body | When |
|---|---|---|
| `200` | `{ "started": true, "rebuilt": [...] }` | the run was started directly |
| `200` | `{ "queued": true, "rebuilt": [...] }` | the follow-up went through the queue. It may start at once |
| `200` | `{ "queued": true, "afterRun": true, "waiting": 1, "rebuilt": [...] }` | the card is running. It is sent when that run ends |
| `404` | `{ "error": "not found" }` | unknown card |
| `409` | `{ "error": "Nothing to rebuild: this card is not behind a breaking contract change." }` | nothing in `stale`. This includes an unreadable index |
| `409` | `{ "error": "<follow-up error>" }` | the follow-up was refused |

`rebuilt` has one entry per contract, such as
`{ "name": "api", "from": 1, "to": 3 }`.

A rebuild needs a session to resume. A card with no session answers `409` with
the follow-up error, which starts with `no session to resume`. A running card
that already has 10 follow-ups waiting is refused the same way. Show `error` as
it is.

## 4. Knowing before you ask

Run `staleEntries(task, contracts)` from `public/js/stale.js`, where
`contracts` is the list from `GET /api/contracts`. The card is blocked when any
entry has `breaking: true`.

To print the same sentence as the server (`blockReason` in `lib/stale.js`):

1. Keep the entries with `breaking: true`, in the order given.
2. Turn each into `<name> v<builtVersion>, v<latestVersion> is out and breaks it`.
3. Join them with `; `.
4. Put `Cannot merge: built against ` in front and `. Rebuild the card first.` after.

With no breaking entries the sentence is an empty string. Two contracts give:

```
Cannot merge: built against api v1, v3 is out and breaks it; db v2, v4 is out and breaks it. Rebuild the card first.
```

The browser cannot predict the unreadable index case. Always handle the `409`.

## 5. What lifts a block

- A rebuild, any other follow-up, or a re-run. Each one rewrites `contractsUsed`.
- The newer version no longer counting as breaking for the card. Adding a pin to
  `uses` does this at once. The check looks only for a pin on that name, not
  which version is pinned. [Marking a version not
  breaking](contract-compat.md#5-marking-a-version-not-breaking) does it too,
  once every breaking version after the card's own is marked.

**The block lifts when the run starts, not when it finishes.** `contractsUsed`
records what the run was given, not what the agent did with it. A rebuild that
is still running, fails or changes nothing leaves the card unblocked, so check
the result before merging. A rebuild still waiting to start stays blocked.

## 6. What the gate does not cover

Merges made on GitHub or with `gh`. The board cannot stop those. When the PR
watcher finds such a merge on a blocked card, it adds one line to the card's
transcript and still marks the card done:

> PR watch: this PR merged outside the board while the card was built against api v1, and v3 breaks it. Check the merged code against the current contract.

It adds no line when the contracts index cannot be read.

---

See [contracts.md](contracts.md) and [contract-compat.md](contract-compat.md).
