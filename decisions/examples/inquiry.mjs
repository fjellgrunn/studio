// An in-process owner directory with a deliberately interrupted transport.
// In a real adapter the owner authenticates the sender and deduplicates each
// scope, inquiry and round. Only the declared pool-open/1 fact is returned.
import assert from "node:assert/strict";
import { advanceInquiry, beginInquiry, investigate } from "@fjell/decisions";
import { offer } from "./setup.mjs";

const catalogue = [
  offer("AMS", 128, 600),
  offer("HEL", 96, 700),
  offer("FRA", 128, 900),
  offer("DUB", 256, 1200),
].map((pool) => ({ ...pool, owner: pool.id + "/ops", cost: pool.id === "AMS" ? 3 : 1 }));
const spec = {
  id: "choice",
  region: "EU",
  gb: 64,
  ceilingCents: 1200,
  objective: "resilient",
  credits: 3,
  catalogue,
};
let now = 0;
let current = beginInquiry("lab/eu", spec, now);
const host = {
  inquiry(id) {
    assert.equal(id, spec.id);
    return structuredClone(current);
  },
  submit(id, revision, update) {
    assert.equal(id, spec.id);
    assert.equal(revision, current.revision);
    current = advanceInquiry(current, update, now);
    return structuredClone(current);
  },
};
let attempt;
await assert.rejects(
  investigate(host, spec.id, async (ticket) => {
    attempt = ticket;
    throw Error("Interrupted");
  }),
  /Interrupted/,
);
assert.equal(current.spent, 1);

const calls = [];
const owners = new Map([
  [
    "HEL/ops",
    () => ({ open: now < 5, from: now, until: now < 5 ? 5 : 60, revision: now < 5 ? 1 : 2 }),
  ],
  ["FRA/ops", () => ({ open: true, from: 0, until: 60, revision: 1 })],
  ["DUB/ops", () => ({ open: true, from: 0, until: 60, revision: 1 })],
  ["AMS/ops", () => ({ open: false, from: 0, until: 60, revision: 1 })],
]);
async function ask(ticket) {
  if (calls.length === 0) assert.deepEqual(ticket, attempt);
  assert.equal(ticket.operation, "pool-open/1");
  assert.equal(ticket.scope, "lab/eu");
  assert.equal(ticket.owner, ticket.pool + "/ops");
  calls.push(ticket.pool);
  const read = owners.get(ticket.owner);
  assert(read);
  return read();
}
await investigate(host, spec.id, ask);
assert.equal(current.plan.answer, "yes");
assert.equal(current.spent, 2);
assert.deepEqual(calls, ["HEL", "FRA"]);
console.log("Two qualifying pools confirmed for", current.spent, "credits.");
now = 5;
host.submit(spec.id, current.revision, { kind: "tick" });
assert.equal(current.plan.answer, null);
await investigate(host, spec.id, ask);
assert.equal(current.plan.extra, 1);
assert.equal(current.plan.witness.focus, "DUB");
assert.equal(current.spent, 3);
console.log("After expiry, one more credit could resolve", current.plan.witness);
// Funding is an explicit owner operation.
host.submit(spec.id, current.revision, { kind: "fund", amount: 1 });
await investigate(host, spec.id, ask);
assert.deepEqual(calls, ["HEL", "FRA", "HEL", "DUB"]);
assert.equal(current.plan.answer, "yes");
assert.equal(current.spent, 4);
console.log("Asked", calls.join(", "), "and stopped at", current.spent, "credits.");
