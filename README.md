# Fjell Studio

Inspect a Fjell Item in SQLite, compare its stored fields with a REST or GraphQL response, and verify a query against a contract. The browser application uses synthetic records and runs locally.

[Open Studio](https://getfjell.com/studio/index.html) · [Download Studio 0.2.0 for offline use](https://github.com/fjellgrunn/studio/releases/download/v0.2.0/Fjell-Studio.zip)

## Inspect a storage decision

[Open the Decisions demo](https://getfjell.com/studio/decisions.html) or open `decisions.html` in the extracted ZIP. To run the example in Node.js, download the [Decisions package and sample apps](https://github.com/fjellgrunn/studio/releases/tag/v0.2.0) and follow the [storage setup guide](decisions/docs/stores.md).

Stage a hold, an offer or a coverage change. Compare the current answer and its proposed replacement, inspect the evidence, and test a stale approval. Under **Inquiry**, change the objective, spend a limited number of credits on owner replies and advance the clock. Under **Plans**, compare two measured PostgreSQL index trials at a different number of expected reads.

The browser runs the same [TypeScript decision evaluator](decisions/README.md) as the [storage components](decisions/docs/stores.md). The sample session stays in memory. **Open file** accepts a display-only comparison exported from the native PostgreSQL example. The generated report parser in `vendor/lib-postgresql` comes from the browser-safe PostgreSQL report entry. Update it with `node scripts/sync-index-report.mjs` after building the adjacent lib-postgresql checkout. The browser has no database credentials, owner connection or remote write path.

## Query an account entry

Select entry `0`. Compare its complete key with the SQL columns in **Record**. Keep **Effective on** at November 4 and change **Known by** to November 5. A correction changes the amount by $1.00. The total changes from −$35.50 to −$34.50. Set **Known by** back to November 4 to repeat the original read.

The [Cup sample](https://getfjell.com/studio/index.html?journey=cup) is a separate SQL join exercise. It shows how a current relationship can give the wrong historical answer even when every stored row matches.

[Specification](https://github.com/fjellgrunn/specification) ·
[Conformance](https://github.com/fjellgrunn/conformance) ·
[Playbooks](docs/playbooks.md) · [Agent guide](AGENTS.md)

## Build a single file

Use Node 22.14+ or 24 and npm. The build installs the reviewed TypeScript
libraries at the exact public source revisions in the lockfile.

```sh
npm ci
npm test
npm run example
```

Open `dist/index.html` directly, or serve `dist/` on loopback.

```sh
python3 -m http.server 8042 --bind 127.0.0.1 --directory dist
```

Visit [the ledger](http://127.0.0.1:8042/), [Decisions](http://127.0.0.1:8042/?journey=decisions), [the Cup sample](http://127.0.0.1:8042/?journey=cup) or
[the ledger with Rust examples](http://127.0.0.1:8042/?journey=ledger&language=rust).
The HTML embeds SQL, font, images, example listings and runtime code. Once
built, running an experiment needs no service or network. Only language
preference persists across reloads when local storage is available. Opening
external source links requires a connection. Saving a Doctor project writes
a JSON file with this lab's synthetic data to your download directory.

## Operations and results

| Experiment | Observe |
| --- | --- |
| Affected decisions | Stage a hold and check one replacement, one withdrawal, one unchanged proposal and one review. |
| Budgeted inquiry | Ask two owners, expire a reply, and inspect the evidence needed to continue. |
| Index alternatives | Inspect paired timings and storage costs. Test whether an index pays back its build cost at the selected read count. |
| Account ledger | Hold November 4 effective time fixed. Change the knowledge date to November 5. A corrected entry changes the balance by one dollar. |
| Record | Compare the key, SQLite columns, one document branch, REST view, GraphQL result and browser Map. |
| Move data | Copy a few records, continue, inspect the readback, then roll back. A good copy can preserve a bad answer. |
| Graph query | Change limits and hide references. Set a one-call budget and see rejection before reading. |
| Offline edits | Two devices race. Retry the first request, then choose whether to apply the second edit after review. |
| Evidence | Save the exact problem for [Doctor](https://github.com/fjellgrunn/doctor) or [MCP](https://github.com/fjellgrunn/mcp). |

### Optional sample application · historical joins

| Cup sample | Result |
| --- | --- |
| Kickoff → Transfer | The appearance still points to the original registration. The score stays 2–1. |
| Transfer → Today’s club | All 28 records are identical. A different SQL join awards Mina’s goal to Summit. Look at Evidence. |
| Swap goals | Both goals still belong to Harbor. The scorer contract alone detects the mistake. |

## Implementation and limits

The browser build uses the **v0.1.0 source libraries** and their original fixtures. Keep production data outside the lab.
The browser calls [Schema](https://github.com/fjellgrunn/schema),
[Contracts](https://github.com/fjellgrunn/contracts),
[Bridge](https://github.com/fjellgrunn/bridge),
[Graph Planner](https://github.com/fjellgrunn/graph-planner),
[Sync](https://github.com/fjellgrunn/sync), [Time](https://github.com/fjellgrunn/time)
and Doctor. The 18 examples in [the listing manifest](assets/listings.json)
link to the TypeScript, Rust and Python repositories at independently
tested revisions. Changing the listing never switches the lab runtime.

- [Catalog](src/catalog.ts) creates a fresh, relational SQLite database in
  memory using generated table and column names, typed primary and foreign
  keys, deferred constraints and transactions. It stores scalar fields in
  columns and event metadata in JSON. It is scoped to these fixtures.
  A normal run uses embedded WebAssembly. If WebAssembly is unavailable or
  the SQLite module fails to instantiate, a bundled JavaScript build takes
  over. Neither path needs an external database or module download.
  The latter is deprecated by sql.js. Retest both paths before updating it.
- [Journey](src/engine.ts) runs SQL, compares business facts, projects views,
  packs a full document tree, then restores into a second SQLite database.
  A new scenario or date closes both databases. Reloading discards all edits.
- GraphQL.js executes local resolvers on generated types. The REST panel
  shows the generated route and projected body. There is no HTTP server,
  remote store, production cache or authentication service. The graph panel
  uses an in-memory permission-aware reader. The sync panel replays an
  independent record, starting from the original fixture. Graph controls
  and offline edits do not mutate the scoreboard or statement.
- Ledger contracts describe the initial statement. The comparison highlights
  differences, including legitimate historical corrections. Evaluation
  against the original expectation cannot decide business intent.

## Browser checks

Use Python 3.11+ in a fresh virtual environment. Browser checks use the built
document locally and reject external runtime requests.

```sh
python -m pip install playwright==1.66.1
python -m playwright install --with-deps chromium firefox webkit
python tests/browser.py --engine chromium --axe
python tests/browser.py --engine firefox --axe
python tests/browser.py --engine webkit --axe
python tests/decisions_browser.py --engine chromium --axe
python tests/decisions_browser.py --engine firefox --file
python tests/decisions_browser.py --engine webkit --file
```

Use `--url http://127.0.0.1:8042/` to test a served build. The suite
checks all 18 listings, keyboard input, synthetic downloads, nine widths,
engine fallback, the experiment outcomes and selected WCAG rules. Automated
checks provide partial accessibility coverage. Include manual keyboard
and assistive technology review for releases.

## Credits

Fjell code and examples use [Apache 2.0](LICENSE). Synthetic records derive
from [example-team](https://github.com/fjellgrunn/example-team/tree/785acd728d555d5a5e91841f5bb22b3ba64e72cc)
and the [conformance fixtures](https://github.com/fjellgrunn/conformance/tree/0a8de8c0527b2e43f4296e87cb37485802b75ee2/fixtures).
The Fjell field guide supplied the crests and [DM Sans](assets/OFL.txt).
The single file includes the original notices for GraphQL.js and sql.js.
