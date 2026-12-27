# Working with Fjell Decisions

Start with the [README](README.md). From the source checkout use [the operations reference](docs/operations.md), [storage guide](docs/stores.md) and [test procedure](docs/verification.md).

- Use Node 22.14+ or 24 and the provided lockfile. Keep the root browser entry free of server modules.
- Reproduce a wrong result with a synthetic fixture before editing. Include ID 0, an absent matching row and a later insert. Check the original evidence, current decision, booking revision and outbox cursor.
- Keep the scope, typed key and full location together. A simulated answer, memory, receipt or MCP comparison grants no permission to write.
- Keep the UTC clock, half-open effective interval and integer cents explicit. Preserve complete ranking and the independent full-scan reference.
- Treat a missing source as unknown. Do not fabricate an owner's reply, infer coverage from silence, or retry an external effect without its own idempotency protocol.
- Use only the isolated fixtures for tests. Do not use a live database, deploy, publish, create a real index or send messages as part of verification.

The source-only commands are `npm ci --ignore-scripts`, `npm test`, `npm run example`, `npm run example:inquiry`, `npm run example:mcp`, `npm run verify` and `npm run test:stores` in the coordinated kit. If changing the public core, also test Studio from the parent checkout. A tarball consumer can run the packaged examples after local installation.

The database-specific code and SQL tests belong to the corresponding storage components. Run the native PostgreSQL suite in the separate lib-postgresql checkout. Use `node scripts/sync-index-report.mjs --check` at the Studio root after changing the PostgreSQL report parser. Do not edit its generated browser copy by hand.
