# Fjell Decisions

Fjell Decisions stores a proposed database edit together with the facts that justified it. When the facts change, the application can withdraw a pending edit, retire notes derived from it or flag a completed edit for review.

The first operation is `reserve-storage/1`. It selects the lowest monthly price for a reservation in one region, subject to available capacity, price limits, hold intervals and policy coverage. Pool ID breaks ties. An owner can approve one revision-checked change to a reservation in the chosen store. External provisioning is outside this operation.

**Version 0.2.0** · TypeScript ESM · Node 22.14+ or 24 · [GitHub release](https://github.com/fjellgrunn/studio/releases/tag/v0.2.0)

Install the released package in a Node project.

~~~sh
npm install --save-exact https://github.com/fjellgrunn/studio/releases/download/v0.2.0/fjell-decisions-0.2.0.tgz
~~~

## Where each feature lives

Choose [a storage component](docs/stores.md) for durable use. Install that component beside Decisions using its versioned guide. The core has one direct runtime dependency, `@fjell/schema`. It works without an ORM, SQL driver, MCP server or optimizer.

* `@fjell/decisions` evaluates proposals, replays evidence, simulates edits and plans inquiries.
* `@fjell/decisions/store` supplies `StoredDecisions` and `inspectArchive`. Backend-specific implementations live in the individual `@fjell/lib-*/decisions` modules.
* `@fjell/lib-postgresql/decisions` supplies the PostgreSQL host using pg. Existing v1 applications change their import and reopen the same schema.
* `@fjell/lib-sequelize/decisions` uses an existing Sequelize connection with SQLite or PostgreSQL and a dedicated table. It has a separate storage format.
* `@fjell/lib-postgresql/optimizer` runs the temporary index experiment. `@fjell/lib-postgresql/report` compares saved measurements.

[File and MongoDB QuickStarts](docs/stores.md) · [Guarantees](docs/operations.md) · [Verification](docs/verification.md)

## Quickstart 1 · Try a change

From the `decisions` directory of the source checkout, run the following commands.

```sh
npm ci --ignore-scripts
npm test
npm run example
```

[The example](examples/demo.mjs) creates three requests. Adding hold `0` under pool `HEL` changes eligibility without editing a pool record. The hold only affects decisions for which Helsinki mattered.

| Request | Current | With hold | Result |
| --- | --- | --- | --- |
| 0 · EU · 64 GB · €10 cap | HEL €7 | FRA €9 | Withdraw the old proposal and ask for approval again |
| 1 · EU · 64 GB · €8 cap | HEL €7 | No match | Withdraw the proposal |
| 2 · EU · 128 GB · €10 cap | FRA €9 | FRA €9 | Keep the decision and leave subscribers idle |

The first proposal is also the basis of two memory entries. Both become unavailable to `recall`. Retrying the approved Frankfurt request returns the previous receipt at revision 2.

### Use the package from an application

Create a tarball with `npm pack`. In a consumer project, install that file with `npm install /path/to/fjell-decisions-0.2.0.tgz`. Save this example in `example.mjs` and run `node example.mjs`.

```js
import { LocalDecisions, decide, inspect } from "@fjell/decisions";

const now = Date.UTC(2030, 0, 1, 9);
const host = new LocalDecisions("sample/eu", {
  complete: true,
  validUntil: now + 3600000,
  goals: [{ id: 0, region: "EU", gb: 64, ceilingCents: 1000 }],
  offers: [
    { id: "HEL", region: "EU", gb: 96, cents: 700 },
    { id: "FRA", region: "EU", gb: 128, cents: 900 }
  ]
}, () => now);

const observer = host.reader();
const current = await decide(observer, "reserve-storage", 0);
const changes = [{ kind: "hold", pool: "HEL", id: 0, from: now, until: null }];
const report = inspect(host.snapshot(), changes);
console.log(report.rows[0].action); // replace
console.log((await current.without("HEL")).answer.pool); // FRA

// Only the host applies an input change or accepts an edit.
host.apply(changes, report.version);
console.log(host.approve(current.key, "old").status); // withdrawn
const fresh = await decide(observer, "reserve-storage", 0);
console.log(host.approve(fresh.key, "confirm-1").status); // applied
console.log(host.approve(fresh.key, "confirm-1").status); // replayed
```

## Quickstart 2 · Inspect the decision in Studio

Build the parent Studio checkout with `npm ci` and `npm test` from its root. Open `dist/decisions.html` in a browser. The alternative `dist/index.html?journey=decisions` opens the same panel.

1. Select **Block Helsinki** and reservation **0**. Switch between **D001** and **Preview** to see which pool has a matching hold. The €12 second option is the minimum ceiling for an alternative if Frankfurt fails. Only one pool is purchased.
2. Choose **Apply change**, then **Try old D001**. The stale proposal cannot write. Select **Approve** for the current proposal and **Retry approval**. Compare the revision and receipt.
3. Use **Reset**, select **Report a past Helsinki hold**, select reservation **3** and apply it. The 08:50 receipt remains visible. A later correction covers the approval time and opens a review even though the hold ended at 08:55.
4. Use **Export JSON** or **Open file** to exchange a display-only comparison. Imported files contain no action handles. Anyone with a copy can see the included prices, IDs, answers and booking summaries. Use synthetic data.

## Quickstart 3 · Ask owners under a budget

```sh
npm run example:inquiry
npm run verify
```

[The inquiry example](examples/inquiry.mjs) uses synthetic owner functions. It retries an interrupted question, withdraws a conclusion when a reply expires, and requests another credit only if an affordable question could change the result. For an interactive run choose **Inquiry** in Studio. Switch the goal to see why the first question changes.

The planner enumerates up to eight Boolean owner answers. It maximizes conclusive outcomes under the credit limit, then minimizes total query cost. The verifier includes an independent exhaustive calculation for every partial observation in the four-owner fixture and a separate full scan of changing reservation records. No language-model service is required.

## Quickstart 4 · Reopen a file-backed decision

Install the filesystem package and Decisions release in a sample application as described in [Decision storage](docs/stores.md). Run the [file example](examples/files.mjs) using `node node_modules/@fjell/decisions/examples/files.mjs`. The example persists an approval, reopens it, retries it, and reads an earlier edition. The booking remains at revision 2.

## Quickstart 5 · Run a PostgreSQL lab

Use the separate `lib-postgresql` checkout for the native PostgreSQL component. Its README describes the new import path, isolated server and existing v1 schema. The source kit contains `lib-postgresql/docs/postgres.md` with the full permissions and operations guide. After building the kit, run these commands in `lib-postgresql` with PostgreSQL 16 or 17 binaries on PATH.

```sh
npm run lab:native
bash scripts/native.sh --export > comparison.json
bash scripts/native.sh --measure > measurement.json
```

Open the first file in Studio. To inspect the second file select **Plans** and **Open measurement**. The measurement uses temporary tables and rolls back both index trials. No index is activated on a user table.

## Quickstart 6 · Connect a read-only MCP client

The source checkout installs the optional SDK and Zod as development dependencies. Applications using this entry point install `@modelcontextprotocol/sdk@1.32.3` and `zod@4.6.7`.

```sh
npm run example:mcp
```

[The example client](examples/client.mjs) launches [a local stdio server](examples/stdio.mjs) against synthetic data. An authenticated application can use `decisionServer(host, { goal: 0, portfolio: [1, 2] })` from `@fjell/decisions/mcp` with a host-bound inspector. The application determines the accessible reservation and impact set before accepting a client. Use one server instance per authorized session.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `decision` | None | Current answer, stored booking, review |
| `explain` | `id` | Historical answer, tested pools, coverage, withdrawal and receipt revision |
| `check` | `id` | Current key and status |
| `fallback` | None | One-pool and two-option price thresholds |
| `quote` | `gb`, `ceilingCents` | Another request for the same reservation and region |
| `without_pool` | `pool` | Choice with that pool excluded |
| `impact` | `pool` | Effect of adding a hold on permitted reservations |

Clients may subscribe to the reservation resource. The host calls `flush(after)` and persists its returned cursor, draining further pages while `more` is true. The client rereads the resource after a signal. No tool accepts a scope, actor, database statement, external URL, budget increase or approval. Read requests may materialize already-authorized inbox changes or reached deadlines.

## Distribution

The shared engine, storage adapters, MCP server and optimizer binding have independent entry points. The Studio build uses the browser-safe core only. A packaged consumer gets the compiled modules, declarations, docs and examples. The test suite, CI and Docker launcher are source-checkout tools.

[Apache License 2.0](LICENSE) · [Agent instructions](AGENTS.md)
