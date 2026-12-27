// This example runs locally. The observer receives a restricted reader.
import assert from "node:assert/strict";
import { decide, inspect, explore } from "@fjell/decisions";
import { block, open, goal } from "./setup.mjs";

const host = open(),
  reader = host.reader();
const first = await decide(reader, "reserve-storage", 0);
assert.equal(first.answer.pool, "HEL");
assert.equal((await first.without("HEL")).answer.pool, "FRA");
host.remember({ id: "offer", text: "Helsinki qualifies.", sources: [first.key], parents: [] });
host.remember({ id: "proposal", text: "Use the Helsinki price.", sources: [], parents: ["offer"] });

const snapshot = host.snapshot();
const preview = inspect(snapshot, [block]);
assert.equal(preview.affectedMemories, 2);
const revised = explore(snapshot, goal(0, 64, 1200), { changes: [block] });
assert.equal(revised.fallback.pool, "DUB");
assert.equal(host.read().version, snapshot.version);
console.table(
  preview.rows.map((r) => ({
    request: r.goal.id,
    before: r.before.pool,
    after: r.after.pool,
    effect: r.action,
  })),
);
console.log("Minimum monthly cap for two alternatives", revised.resilientCents, "cents");

// The application owns both the source change and any approval. A notification
// conveys no permission to reserve capacity.
host.apply([block], preview.version);
assert.equal(host.recall("proposal"), null);
assert(host.memoryTrace("proposal").every((m) => m.retiredAt !== null));
const revoked = host.approve(first.key, "old");
assert.equal(revoked.status, "withdrawn");
const current = await decide(reader, "reserve-storage", 0);
const receipt = host.approve(current.key, "approval-1");
assert.equal(receipt.status, "applied");
assert.equal(host.approve(current.key, "approval-1").status, "replayed");
assert.equal(host.read().goals[0].booking.revision, 2);

const controller = new AbortController();
for await (const event of first.watch({ after: snapshot.cursor, signal: controller.signal })) {
  console.log("Observed", event.cursor, event.kind, event.ref?.key.pk);
  if (event.kind === "receipt") controller.abort();
}
assert.equal((await first.explain()).replayed.pool, "HEL");
console.log("Stored", receipt.receipt.after.pool, "at revision", receipt.receipt.after.revision);
