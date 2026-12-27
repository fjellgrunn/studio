# Operations and guarantees

## Decisions and evidence

A reservation ID is a nonnegative safe integer. Decision IDs begin at one within each scope. A decision reference combines that scope with a typed key. For example, decision 1 belongs to reservation 0.

```json
{
  "scope": "sample/eu",
  "key": { "kt": "decision", "pk": 1, "loc": [{ "kt": "reservation", "lk": 0 }] }
}
```

The evaluator uses `@fjell/schema` to validate keys, with the immediate parent first. A sibling or a stringified zero is a different address. The application owns the scope and authorization. Possessing a key gives no permission to read or approve it.

All times are UTC Unix milliseconds. A hold includes its start and excludes its end. A null end means open-ended. Recorded evidence distinguishes when the rule applied from when it was observed. Prices are integer cents per month, capacity is integer GB and IDs for pools and regions are uppercase codes. Offers sort by price, then by ASCII pool ID.

1. A disabled grant produces `revoked`. Missing or expired coverage produces `unknown`. Neither result supports an approval.
2. Subtract other stored assignments on the pool. A proposal consumes no capacity. Exclude the target's own current assignment when considering its replacement.
3. Filter on region, required capacity, monthly cap and the absence of a matching hold. Select the first eligible offer. With complete coverage and no match, the outcome is `unavailable`.
4. Recompute the entire bounded set on each source change or effective boundary. A newly inserted cheaper pool or a first matching hold can retire a prior decision without any change to the old winning offer. Unrelated changes preserve the key and emit no decision event.
5. Keep a valid decision active while its support is renewed. Store the original evaluation and a second copy of the accepted evidence at approval. Replay reconstructs the historical outcome. It does not ask today's catalogue.

| Method | Behavior |
| --- | --- |
| `decide(reader, "reserve-storage", id)` | Read the current registered goal. The returned key and answer identify that evaluation. |
| `handle.explain()` | Return the historical decision, replayed result, withdrawal and receipt if any. |
| `handle.without(pool)` | Rerun the current goal excluding one in-region pool. |
| `handle.missingEvidence()` | Return the current coverage gap, or null. |
| `handle.watch(options)` | Stream decision, review and receipt signals for that reservation. |
| `host.preview(changes)` | Return the current version, affected and unchanged IDs and notes that would retire. |
| `inspect(snapshot, changes)` | Return a display-only comparison, including the old booking revision. |
| `explore(snapshot, goal, { changes, without })` | Try request terms, proposed source edits and a set of pool outages on a detached copy. |
| `host.apply(changes, version)` | Reevaluate under an expected scope version. Add a goal using a `request` change. |
| `host.approve(ref, requestId)` | Accept one current authorized proposal or report its refusal. Record the before and after booking, epoch, actor and evidence. |

A quote includes the lowest feasible ceiling and the ceiling that admits a second independent choice. `extraCents` is the increase from the supplied cap to that second threshold. Null means the threshold could not be established. These are alternatives for one booking. They do not promise simultaneous availability, multi-region resilience or an external reservation.

The accepted edit is exactly one local reservation revision. A replay returns the original result even when later evidence changed. Check the current review before using an old receipt. A different request ID against an already-applied decision cannot create another edit. Acting on a replacement requires a new approval.

## Memory and corrections

Use `remember({ id, text, sources, parents })` to record a derived note. Each source must be a current selected decision. Each parent must be an existing active note. A new immutable ID and existing parents guarantee an acyclic graph. The application retires transitive descendants in creation order and emits one retirement for each note. `recall(id)` returns null for missing or retired content. `memoryTrace(id)` gives the host an ordered list of ancestor IDs, source keys and recording and retirement times. It omits text. Use `explain(ref)` for the reason each source was superseded.

Corrections preserve the original record. If an updated hold covers the original decision, a superseding evaluation invalidates earlier dependencies even if the current pool qualifies again. A hold that covers the actual approval can require review after the hold ended. `reassessReceipt(receipt, snapshot)` applies the snapshot's known hold windows at the approval time while keeping the accepted policy, prices and capacity fixed. It answers a specific historical question. It does not reconstruct past prices, grants or capacity changes from a future database.

Review flags describe the current discrepancy. They clear when the discrepancy is resolved or an approved replacement supersedes the previous assignment. Earlier review events remain in the outbox. The pilot has no provider migration, cancellation or automatic compensation.

## Owner inquiries

A separate advisory inquiry asks whether any two eligible pools are open (`resilient`), or which open pool has the lowest price (`cheapest`). The host supplies an allowed catalogue of owners, fixed scope and terms. The agent only uses the named operation `pool-open/1`.

- `startInquiry(spec)` persists a host-approved budget. `inquiry(id, revision?)` returns the current or a historical revision.
- `submit(id, revision, command)` checks the current revision. The `ask` command charges the question once and persists a ticket before any external call. `fund` increases the limit explicitly. `reply` matches the outstanding ticket. `correct` matches an already accepted ticket and requires a greater source revision.
- `investigate(host, id, ask, maxQuestions)` issues at most eight calls per run. The application supplies the transport. An interrupted attempt keeps a pending ticket. A retry rechecks permission and redelivers the same ticket. The receiving owner must deduplicate the scope, inquiry and round. Each ticket incurs one local debit. Network delivery can repeat.
- A Boolean reply is valid only inside its interval. A null reply leaves the fact unknown and blocks repeating the question until expiry. A correction can settle the inquiry while another question is in flight. The pending ticket then closes without a refund. A grant rotation revokes the inquiry. A new inquiry needs fresh authority.
- `plan` maximizes conclusive cases, then minimizes summed cost over compatible cases. A remaining tie goes to the cheapest offer, then the first pool code. This is exhaustive finite enumeration with equal case weights. A witness identifies two compatible assignments differing in one fact. `extra` is the least additional budget that enables a useful investigation. It is zero for a settled or already actionable plan and null if more money alone cannot help.
- `knownAt` reads the facts of a specific revision at or after its observation. Retrieve an earlier revision for an earlier knowledge time. An answer can expire even without a new reply. Current source corrections change the current conclusion while earlier revisions remain available.

Authenticate owner replies and configure any transport timeout, disclosure policy or spending limits beyond the inquiry credits in the host. Independent owners may observe different source revisions. Inquiry answers do not authorize reservations and are never imported into the authoritative pool catalogue automatically.

## Capacity and error handling

The initial implementation bounds a scope to 64 goals, 64 pools, 64 hold records, 512 active memories and 128 outstanding inquiry heads and active studies each. Memory has at most 32 direct inputs. A change set has up to 128 operations. An event page has up to 200 entries. Each inquiry has up to eight offers, a 4,096-credit lifetime budget and question costs of 1–128. Stored history grows with use.

Use `DecisionError.code` to handle invalid input, unsupported size, missing data, concurrent changes, access denial, clock regression, corruption, cursor errors and expired evidence. Surface the reason for refusals to authorized owners. The MCP adapter deliberately returns a generic error to clients for invalid or unavailable requests. Standalone comparison files are limited to 256 KiB, parsed against a closed shape and rendered as untrusted display data. File syntax alone cannot establish provenance.
