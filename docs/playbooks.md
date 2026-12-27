# Fjell Studio playbooks

## Replay a correction

Select Account ledger. Keep the effective date on November 4. Switch Known by
from November 4 to November 5. Expect −$35.50 and −$34.50. Select November 8
to see the scheduled −$9.00 entry. At November 10, as known November 7, the
cancellation is effective. The maps purchase remains. Restore both dates to November 4.
Choose which reporting cutoff matters before accepting a changed balance.

## Sample application · detect an incorrect historical join

1. Choose Cup sample, then Transfer. Confirm Harbor 2–1 and three passing checks.
   Select Mina and compare Record → SQL with Record → Item. The match owns
   appearance 0. The registration key includes season 2026 and Harbor.
2. Choose Today’s club. The 28 records have not changed. Evidence shows the
   active-registration join and the changed team totals. Save the project.
3. From a built [Doctor checkout](https://github.com/fjellgrunn/doctor),
   run `node dist/cli.js check /path/to/fjell-cup-project.json --json`.
   Expect a failed check and `API_DRIFT`. Use that exit status as evidence.
   A [local MCP server](https://github.com/fjellgrunn/mcp) can inspect the
   same report without passing records to an agent.
4. Return to Transfer and compare the query and resulting answers. Separately
   try Swap goals. The individual scorer check should be the only failure.
   Never adjust expected results just because a copy verified.

## Test storage, graph and edit boundaries

- Advance a copy part way. Check the count, then roll back. Complete another
  copy and verify again. In Node tests a competing revision must block both
  stale resume and rollback, even when data bytes are unchanged.
- Restrict players or merchants and inspect the graph output. Change the
  page size and the call budget. The report export uses the full default
  plan so it stays comparable across interactive selections.
- Send A, then B. A stale B never changes the record. Replaying A cannot
  bump the revision. Choose approval only after reading the conflict and
  use a new ID and fresh revision for that decision.

## Refresh the examples

1. Review each component's exact public source and Actions run. Check the
   corresponding `examples/demo.*` and README. Update the pinned dependencies,
   the lockfile, fixtures, listing text, paths and immutable revision links
   together. Preserve all original notices.
2. Run `npm ci`, `npm test` and `npm run example`. Run all three Playwright
   commands from the [README](../README.md) with the new build. Verify the
   exported project using the pinned Doctor CLI. Record build checksums.
3. Compare the standalone file with the candidate field guide. Keep older
   revisions and use the guide's preview and rollback process. Building the
   lab never publishes a package or changes a hosted site.

## Which reservations depend on a missing row?

Open `dist/decisions.html` after a local build. Record the key and booking revision for request 0. **Block Helsinki** adds hold 0. The existing price and capacity rows do not change. The pending answer moves from HEL to FRA because eligibility requires the absence of a matching hold.

Compare **D001** and **Preview** in the Evidence panel. Apply the change, try the withdrawn key and check the revision. Approve the current key, retry and verify one edit. Under **Trace the original estimate**, follow the retired parent to the original decision. Select request 3 to inspect the earlier assignment.

For PostgreSQL, owner inquiries, MCP and measured alternatives, use the [Decisions QuickStarts](../decisions/README.md). Open only synthetic comparison files in this lab.
