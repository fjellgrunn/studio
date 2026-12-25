[![Fjell Studio · Interactive lab. Follow a change from storage to screen.](https://raw.githubusercontent.com/fjellgrunn/.github/852d51c72c2be6148576036a765d66b113c54f45/art/studio.jpg)](https://getfjell.com/studio/index.html)

[Field guide](https://getfjell.com/studio/index.html) · [Library map](https://getfjell.com/architecture.html) · [For agents](https://getfjell.com/agents.html)

# Fjell Studio

> Investigate a changed answer with local fixtures. Switch between match-day and current registration, then explain the score using the evidence.

**Who gets the goal after a transfer?** Replay a match in SQLite. Change the
join, credit a goal to the wrong player, or change which day the bank learned
of a correction. See exactly which assertions fail. Select a player or a
posting and trace its full key, storage representation and client view.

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

Visit [the match](http://127.0.0.1:8042/) or
[the ledger with Rust examples](http://127.0.0.1:8042/?journey=ledger&language=rust).
The HTML embeds SQL, font, images, example listings and runtime code. Once
built, running an experiment needs no service or network. Only language
preference persists across reloads when local storage is available. Opening
external source links requires a connection. Saving a Doctor project writes
a JSON file with this lab's synthetic data to your download directory.

## What to try

| Experiment | Observe |
| --- | --- |
| Kickoff → Transfer | The appearance still points to the original registration. The score stays 2–1. |
| Transfer → Today’s club | All 28 records are identical. A different SQL join awards Mina’s goal to Summit. Look at Evidence. |
| Swap goals | Both goals still belong to Harbor. The scorer contract alone detects the mistake. |
| Account ledger | Hold November 4 effective time fixed. Change the knowledge date to November 5. A corrected entry changes the balance by one dollar. |
| Record | Compare the key, SQLite columns, one document branch, REST view, GraphQL result and browser Map. |
| Move data | Copy a few records, continue, inspect the readback, then roll back. A good copy can preserve a bad answer. |
| Graph query | Change limits and hide references. Set a one-call budget and see rejection before reading. |
| Offline edits | Two devices race. Retry the first request, then choose whether to apply the second edit after review. |
| Evidence | Save the exact problem for [Doctor](https://github.com/fjellgrunn/doctor) or [MCP](https://github.com/fjellgrunn/mcp). |

## What runs here

This **v0.1.0 source release** uses synthetic records for teaching. Keep production data outside the lab.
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
