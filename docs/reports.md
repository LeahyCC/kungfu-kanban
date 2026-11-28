# Reports

## Shadow model routing (optional, Jev)

With `KFK_TYPESAFE_KEY` in the server's environment, each card's first run also
asks [TypeSafe](https://docs.typesafe.ai)'s Jev classifier how hard the card is
and records the model that difficulty would pick (`haiku`, `sonnet` or `opus`) on
the card as `jevRoute`, along with the score, Jev's confidence, and the model
version that answered. The call is pinned to `jev-1.13.0` so the score bands
stay put. A score outside 0 to 2 is ignored and asked again on a later run.
**Nothing is routed:** the card still runs on its own model. The call is in
the background and never delays a launch.

`npm run jev-report` lists Jev's pick, confidence, and version next to the
model each card actually ran on, its cost and its outcome, so you can see
whether routing by it would save money before switching anything on. The
card's title, prompt and acceptance criteria
are sent to TypeSafe; leave the key unset to keep it off. The board reads its own
`KFK_TYPESAFE_KEY` rather than the SDK's usual `TYPESAFE_API_KEY`, so having a
TypeSafe key set for other work never turns this on by accident.

## Flow numbers (`npm run flow-report`)

Every status change goes through `lib/transitions.js`, which records a few
facts on the card as they happen. Cards from before this existed simply lack
them.

| Field | Meaning |
| --- | --- |
| `firstQueuedAt` | ISO time of the first entry into Queued. Written once, never overwritten |
| `firstStartedAt` | ISO time of the first entry into Running. Written once, never overwritten |
| `queuedAt` | ISO time of the latest entry into Queued, for information. Re-parks by the board (cooldown, offline, model fallback, logged-out CLI) do not move it |
| `doneAt` | ISO time a person or the Sensei last marked the card Done (drag, PATCH, `approve_task`). Not set when the PR merging is what moved the card to Done |
| `followUps` | How many follow-up messages the card has actually resumed on (drawer or Sensei `followup_task`), counted when the resume starts. The board's own CI fixes are not counted |
| `sendBacks` | How many times a card in Review or Done went back to Queued or Running instead of being finished: Sensei `reject_task` / `requeue_task`, a drag back, a re-run. Follow-ups and the board's own cooldown / offline / model-fallback re-parks are not counted |

The counters only exist once they go above zero, so a blank cell in the report
means "none recorded", which is zero for a recent card and unknown for an old
one.

`npm run flow-report` reads `data/tasks.json` and `data/archive.jsonl` (or
`KFK_DATA_DIR`) without touching them, and prints one row per card: its status
(`error` only for a card still in Review with an error; otherwise the real
status), queued wait (`firstStartedAt` minus `firstQueuedAt`: how long the card
waited before any work began, across re-parks and re-runs), whether it had
dependencies, follow-ups, send-backs, and done to merged (`prMergedAt` minus
`doneAt`). Done to merged only exists for cards approved before their PR
merged; a card the merge itself moved to Done has no `doneAt`, so the cell is
blank. Cards that never queued (started straight from Backlog), or that
predate `firstQueuedAt`, have a blank wait. The summary line under the table
gives the card count, how many cards carry each field, and the median queued wait
and done-to-merged time.

### Contracts and head start

A card can wait with `after:` (until the other card's PR merges) or with `uses:`
(only until a [contract](contracts.md) is published, usually well before that
merge). Two columns show what contracts did.

**`contracts`** is what the card used and published, such as `uses api@1`,
`pub merge-gate v1`, or both joined with `; `. "Used" is what the last launch was
built against (`contractsUsed`). A card that never launched against a contract
shows what its `uses` lines ask for, such as `uses api`. The cell is blank when
the card has neither.

**`headStart`** is how much earlier a card started than the publishing card's PR
merged:

```
publisher     run ──▶ publishes api v1 ─────────── PR merges
this card                  first start ◀─ head start ─▶
```

It runs from this card's `firstStartedAt` to the `prMergedAt` of the card that
published the version it used. With several contracts the smallest gap is shown.
Read that as a floor: `after:` on all those cards would have waited for the last
merge, so the real saving can be larger.

It is blank when the card has no `contractsUsed` or no `firstStartedAt`, and when
any one of its contracts has no gap to measure:

- no other card in the data published that version (for example, it was posted
  straight to the API)
- the publisher has no `prMergedAt`
- the card started at or after the merge

`contractsUsed` describes the latest launch, but `firstStartedAt` is the first
one. For a card rebuilt against a newer version, the number runs from its first
start to the newer publisher's merge, which can overstate the head start.

### The three groups

Below the summary line, each group that has cards gets its own line:

| Group | Cards in it |
| --- | --- |
| Waited with uses | `contractsUsed` or `uses`, with or without `after:` |
| Waited with after | `after:` and no `uses` |
| No waiting | Neither |

```
Waited with uses: 3 cards. Median queued wait 7m (3 cards); median head start 6m (3 cards); follow-ups 1 on 1 card; send-backs 0.
Waited with after: 4 cards. Median queued wait 22m (4 cards); follow-ups 1 on 1 card; send-backs 0.
No waiting: 14 cards. Median queued wait 1m (5 cards); follow-ups 14 on 9 cards; send-backs 0.
```

`follow-ups 14 on 9 cards` is the total, then how many cards had at least one.
"No waiting" describes how a card was set up: it can still have queued for a free
run slot, and old cards with none of these fields land there too.

**What the numbers can and cannot show:** queued wait for a waiting card is
mostly how long the card it waited on took, so compare groups, not single cards.
The groups are not a controlled test (the cards differ in size and kind, and the
counts are often small), and head start measures time gained before a merge, not
whether the early work needed redoing. Read it next to follow-ups and send-backs.

---

[Back to the docs index](README.md)
