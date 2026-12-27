# Decision storage

A decision identifies a proposed edit and records the evidence for it. A host owns an authenticated scope, checks changes against the latest evidence, and stores the resulting decision, receipt and notifications together. Applications choose a store explicitly.

## Choose the component

| Entry point | Class | How an update is protected | Limit per scope image |
| --- | --- | --- | --- |
| `@fjell/lib-fs/decisions` | `FilesystemDecisionStore` | Publish a synced file at the next unused revision on a private POSIX volume | 8 MiB |
| `@fjell/lib-mongodb/decisions` | `MongoDecisionStore` | Replace a primary document only at the observed generation | 12 MiB |
| `@fjell/lib-firestore/decisions` | `FirestoreDecisionStore` | Create a document or supply its last update time | 900 KiB |
| `@fjell/lib-redis/decisions` | `RedisDecisionStore` | Compare and write a single key with Lua, rejecting expiry | 8 MiB |
| `@fjell/lib-gcs/decisions` | `GcsDecisionStore` | Match the generation used to download the object | 8 MiB |
| `@fjell/lib-duckdb/decisions` | `DuckDBDecisionStore` | Append a unique scope edition in one writer process | 8 MiB |
| `@fjell/lib-sequelize/decisions` | `SequelizeDecisionStore` | Change one row at its expected generation on SQLite or PostgreSQL | 8 MiB |
| `@fjell/lib-postgresql/decisions` | `PostgresDecisions` | Lock a scope and conditionally update normalized tables in a serializable transaction | Separate tables, subject to the documented domain limits |

Each component includes setup and recovery instructions. The storage entry points are opt-in. Consumers of the root Decisions package install only `@fjell/schema` as a direct runtime dependency.

## Install the selected backend

The [release page](https://github.com/fjellgrunn/studio/releases/tag/v0.2.0) includes the comparison app. The four npm components use their stable registry versions. Install the remaining components using their GitHub release tarballs. Keep the generated package lock with the application.

| Component | Version | Guide |
| --- | --- | --- |
| `@fjell/lib-fs` | [5.1.0](https://github.com/fjellgrunn/lib-fs/releases/tag/v5.1.0) | [Setup](https://github.com/fjellgrunn/lib-fs/blob/v5.1.0/DECISIONS.md) |
| `@fjell/lib-gcs` | [5.1.0](https://github.com/fjellgrunn/lib-gcs/releases/tag/v5.1.0) | [Setup](https://github.com/fjellgrunn/lib-gcs/blob/v5.1.0/DECISIONS.md) |
| `@fjell/lib-firestore` | [5.1.0](https://github.com/fjellgrunn/lib-firestore/releases/tag/v5.1.0) | [Setup](https://github.com/fjellgrunn/lib-firestore/blob/v5.1.0/DECISIONS.md) |
| `@fjell/lib-sequelize` | [5.4.0](https://github.com/fjellgrunn/lib-sequelize/releases/tag/v5.4.0) | [Setup](https://github.com/fjellgrunn/lib-sequelize/blob/v5.4.0/DECISIONS.md) |
| `@fjell/lib-redis` | [0.2.0](https://github.com/fjellgrunn/lib-redis/releases/tag/v0.2.0) | [Setup](https://github.com/fjellgrunn/lib-redis/blob/v0.2.0/DECISIONS.md) |
| `@fjell/lib-mongodb` | [0.2.0](https://github.com/fjellgrunn/lib-mongodb/releases/tag/v0.2.0) | [Setup](https://github.com/fjellgrunn/lib-mongodb/blob/v0.2.0/DECISIONS.md) |
| `@fjell/lib-duckdb` | [0.2.0](https://github.com/fjellgrunn/lib-duckdb/releases/tag/v0.2.0) | [Setup](https://github.com/fjellgrunn/lib-duckdb/blob/v0.2.0/DECISIONS.md) |
| `@fjell/lib-postgresql` | [0.1.0](https://github.com/fjellgrunn/lib-postgresql/releases/tag/v0.1.0) | [Setup](https://github.com/fjellgrunn/lib-postgresql/blob/v0.1.0/README.md) |

## Run locally with files

Install the Decisions release and the filesystem package together. The example creates a private temporary directory, saves a proposal, inserts an overlapping hold, approves the replacement, reopens the directory, and retries the approval. It removes its synthetic data at exit.

```sh
npm install --save-exact https://github.com/fjellgrunn/studio/releases/download/v0.2.0/fjell-decisions-0.2.0.tgz @fjell/lib-fs@5.1.0
node node_modules/@fjell/decisions/examples/files.mjs
```

Expect the original answer HEL, the approved answer FRA, booking revision 2 and a replayed receipt.

## Open a store

For any of the first seven components, give the store to the same host. The authenticated application supplies the policy. It must check permission on every call, including retries.

```js
import { StoredDecisions } from "@fjell/decisions/store";
import { FilesystemDecisionStore } from "@fjell/lib-fs/decisions";

export function open(directory, access) {
  return new StoredDecisions(new FilesystemDecisionStore(directory), access);
}
```

For a document store supply a MongoDB driver database or a Firestore server client.

```js
import { StoredDecisions } from "@fjell/decisions/store";
import { MongoDecisionStore } from "@fjell/lib-mongodb/decisions";

export function open(db, access) {
  return new StoredDecisions(new MongoDecisionStore(db), access);
}
```

For the normalized PostgreSQL backend supply a pg pool to the native host directly.

```js
import { PostgresDecisions } from "@fjell/lib-postgresql/decisions";

export function open(pool, access) {
  return new PostgresDecisions(pool, access);
}
```

Use `await host.initialize(seed)` once for a new scope. A host can then read `current(0)`, inspect `preview(changes)`, apply `apply(changes, expectedVersion)`, and accept `approve(ref, requestId)` after explicit approval. Keep the host, store and service client in trusted application code. Give an observer `host.reader()`.

## What a write covers

Every mutable fact for this operation belongs to one scope. The portable store reads an immutable image and its token. The engine advances any reached time boundaries, refreshes inquiries and studies, rechecks grants, and evaluates the operation. One conditional write publishes all changes. A competing write discards the proposed update and forces a reread and re-evaluation. An explicit input version that is now stale yields `CONFLICT`. After twelve unsuccessful attempts the host also returns `CONFLICT`.

A newly inserted matching hold must change the same scope as the booking. This is why validating the reservation row alone is insufficient. Independent application tables, external systems, and edits outside the selected authority require separate coordination. Limit an agent to recommendations where that coordination is unavailable.

The portable path uses the trusted application clock and checks it again just before an approval write. Time can pass in transit to the store. The native PostgreSQL host uses the database clock and checks it within the transaction. No guarantee extends to the wall clock after commit. A past correction can open a review of an accepted reservation.

The storage token is internal. It differs from a proposal key, input version, booking revision, inquiry revision and event cursor. Never reuse it across scopes. Retry an uncertain approval with its original reference and request ID. Save a subscriber cursor with its own effect and deduplicate after a restart.

## History and limits

Portable images retain the entire decision, source, receipt, memory, inquiry, study and event history. Every changed image is serialized in full. Files and DuckDB retain a complete copy at each publication. GCS can additionally preserve named create-only editions. The checksum detects accidental corruption. Keep raw bytes private and restrict access at the store.

Use small scopes and monitor the encoded size. A write beyond the limit returns `LIMIT` without replacing the last committed version. Never trim receipts or counters to recover space. Freeze an exhausted scope for reads. Plan and verify a migration before moving live work or starting a new authority. Use native PostgreSQL for longer histories and independent inbox writers.

`inspectArchive(access, read)` checks read permission and returns detached state, receipts, events, withdrawals and decisions as they were recorded. It never advances the clock, opens a live host or approves an edit.

## Optional analysis

Install the [Optimizer 0.2.0 release](https://github.com/fjellgrunn/optimizer/releases/tag/v0.2.0) alongside Decisions. `study(host, input)` and `reviewStudy(host, id, epoch)` from `@fjell/decisions/optimizer` work with every persistent host. The trial runs outside the write transaction. The host rechecks the scope version and booking before saving the result. The caller owns the workload revision and must call `host.withdrawStudy(id, epoch)` when the workload changes. PostgreSQL index measurement lives in `@fjell/lib-postgresql/optimizer`.

For the MCP entry install `@modelcontextprotocol/sdk@1.32.3` and `zod@4.6.7`. The read-only tools expose a host-selected projection. They have no approval capability.
