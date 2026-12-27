# Measurement and verification

Run these commands from the Decisions source checkout with Node 22.14+ or 24. The core suite has no database dependency.

```sh
npm ci --ignore-scripts
npm test
npm run example
npm run example:inquiry
npm run example:mcp
npm run verify
npm pack
```

For the cross-store suite, build the related components in adjacent directories as supplied in the kit. Use `npm ci && npm run build` in each storage checkout, including the native SQLite driver for Sequelize. Use Python 3.10+, Bash and Java 21. Add PostgreSQL 16 or 17 binaries, `redis-server`, `mongod` and `fake-gcs-server` to PATH and set `FJELL_FIRESTORE_JAR` to the absolute path of the Cloud Firestore emulator jar. Run `npm run test:stores` here. The launcher uses disposable directories and private sockets or loopback ports. It does not use a cloud project. The file tests require a POSIX volume. Two separate Node processes issue parallel calls with identical IDs and reopen the effects after a Redis server restart. The only data passed between them is the original request ID and decision reference. The rest of the suite races writes, checks scope isolation, replays history and injects a lost response.

The native PostgreSQL tests now live with their adapter. In `lib-postgresql`, use `npm test && npm run lab:native` or select `PG_MAJOR=16 npm run lab` and `PG_MAJOR=17 npm run lab` with a local Docker Engine. Generate the comparison JSON with `bash scripts/native.sh --export > comparison.json` and the timings with `bash scripts/native.sh --measure > measurement.json`.

The source suite uses the default production TypeScript settings, including the declaration checks. For the browser, install the parent Studio project separately and follow its README. With Playwright installed, run `python tests/decisions_browser.py --engine chromium --axe --snapshot ../lib-postgresql/comparison.json` from the Studio root. Supply `--file` with Firefox or WebKit to exercise direct file navigation as well.

## Correctness references

| Check | Evidence |
| --- | --- |
| Full reservation scan | The independent evaluator in `examples/verify.mjs` recomputes free space, rank, effective holds and both price thresholds from each snapshot. It checks stale attempts, replay, idempotency and contiguous cursor pages. |
| Owner choices | `examples/policy.mjs` enumerates all 1,296 states and 4,096 compatible continuations across two goals, four owners, partial facts and budgets from zero to seven. It checks answers, abstention, expenditure, witnesses and the preferred first question. |
| Concurrency | Two real connections compete for the last capacity. Another test interleaves approvals and independent inbox inserts in both orders. Duplicate requests race and replay after a simulated lost response. |
| Recovery | Injected failures after the conditional edit must leave the previous booking, cursor and receipt set intact. A restarted host can follow memory parents, recover an outstanding ticket and read earlier conclusions. |
| Clock | Cross both ends of a hold between reads. Expire authority during approval. Check a watched reply before the normal polling interval. Apply a correction that covers a receipt and has already ended. |
| Exposure | Exercise scoped MCP calls and notifications, read-only file imports, live denial, per-owner checks, and independent PostgreSQL application and writer roles. |
| Outcome parity | Reject reordered, missing, duplicated or altered values, identity type changes, a changed page cursor or stale source revision. Keep the current plan on poor economics or latency regression. |

## Measured PostgreSQL alternatives

The separate `@fjell/lib-postgresql/optimizer` fixture builds two private temporary tables from the same 16,384 generated records. Eight ordered, limited reads supply observations. Each candidate gets 32 held-out reads against an independent baseline. The sample alternates execution order. Both candidate indexes are transaction-local and rolled back to a savepoint. The example verifies removal. No application index is created.

`comparePlans(workload, epoch)` calls the pinned `@fjell/optimizer` in dry-run mode. The host supplies a runtime scope, catalogue, policy, observations and an isolated comparison adapter. Matching scope symbols and read-only flags are host assertions. The caller must actually point the adapter at private copies. The comparison accounts for the measured build and storage costs over the declared horizon. The laboratory has zero external egress and no concurrent production writers or replication lag. Its timings cannot predict a production speedup. The optimizer can abstain or abort.

`study(host, input)` from `@fjell/decisions/optimizer` binds the trial to a decision, reservation revision, workload revision and expiry. It releases the scope guard while the laboratory runs and requires the same scope version on return. A concurrent edit discards the stale trial. The persisted trace contains aggregate measurements and a proposed plan kind. It omits SQL, returned rows and the application's binding strings. The active optimizer generation stays at zero.

Use `reviewStudy(id, epoch)` to read a report and its retirement reason. A new epoch supersedes the prior report. A decision change, booking revision or deadline retires current advice on the next observation. When the workload changes, the application calls `withdrawStudy(id, epoch)` or starts a new epoch. Rollout, canary traffic and physical changes are outside this API.

## Inspect a run offline

In Studio open **Plans**. The included measurement comes from a PostgreSQL 17.12 run of the supplied synthetic workload. The **Open measurement** control accepts the bounded `fjell.decisions.index-lab/1` JSON emitted by `--measure`. The file contains the paired aggregate measurements, status and cost model. It omits scope, keys, binding strings, target records and SQL. Only complete dry runs with zero remaining indexes are eligible.

Projected current cost is baseline mean latency times the read count. Projected index cost is mean indexed latency plus any additional per-read cost, multiplied by the read count, plus the fixed cost. The fixed cost accounts for exploration, build, lock, lag and storage. Among trials that pass all checks, the greatest relative saving wins. Different trials use paired, independently timed baselines. The browser holds those measurements fixed while projecting a different read count. Changing the estimates never reruns SQL or adopts a plan.

On the included run, the 10% savings threshold keeps the current plan for 100 reads. It favors the covering index at 209 reads and the narrow index at 25,000. The choices and thresholds depend on the run. They are examples of interpreting a report and do not predict a different workload.

## Placement

`placementLab` adapts an isolated revision-pinned projection reader. Supply an independent SQL reference, the same view and revision, distinct held-out requests and the measured cost function. Both sides must use the same authorized projection and ordering. A mismatch prevents recommendation.

The integration fixture uses the actual `@fjell/placement` PostgreSQL implementation and pinned range reads. A memory-backed test object device implements the storage calls. The SQL projection is computed independently. The test rejects an altered value and a stale revision. It does not measure cloud object costs, replication, a production cache or network failures of a real provider.
