import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalDecisions } from "@fjell/decisions";
const offers = [
  { id: "HEL", region: "EU", gb: 96, cents: 700 },
  { id: "FRA", region: "EU", gb: 128, cents: 900 },
  { id: "DUB", region: "EU", gb: 256, cents: 1200 },
  { id: "IAD", region: "US", gb: 128, cents: 300 },
];
const goal = { id: 0, gb: 64, ceilingCents: 1000, region: "EU" };
const block = { kind: "hold", pool: "HEL", id: 0, from: 0, until: null };
function fixture() {
  let now = 100;
  const db = new LocalDecisions(
    "tenant/a",
    { offers, goals: [goal], complete: true, validUntil: 1000 },
    () => now,
  );
  return {
    db,
    advance: (t) => {
      now = t;
    },
  };
}
test("a new zero-key hold changes the answer without touching the winner", () => {
  const { db } = fixture();
  const d = db.current(0);
  assert.equal(d.answer.pool, "HEL");
  assert.deepEqual(d.ref.key, { kt: "decision", pk: 1, loc: [{ kt: "reservation", lk: 0 }] });
  const before = db.read();
  const impact = db.preview([block]);
  assert.deepEqual(db.read(), before);
  assert.equal(impact.impacts[0].reason, "hold");
  db.apply([block], impact.version);
  assert.equal(db.current(0).answer.pool, "FRA");
  assert.equal(db.approve(d.ref, "stale").status, "withdrawn");
  assert.equal(db.explain(d.ref).replayed.pool, "HEL");
  assert.equal(db.read().goals[0].booking.revision, 1);
});
test("a receipt survives a correction and a later approval", () => {
  const { db } = fixture();
  const d = db.current(0);
  const accepted = db.approve(d.ref, "first");
  assert.equal(accepted.status, "applied");
  db.apply([block], db.read().version);
  assert.equal(db.read().goals[0].review.reason, "hold");
  assert.equal(db.read().goals[0].booking.pool, "HEL");
  assert.equal(db.approve(db.current(0).ref, "next").status, "applied");
  const replay = db.approve(d.ref, "first");
  assert.equal(replay.status, "replayed");
  assert.deepEqual(replay.receipt, accepted.receipt);
  assert.equal(db.read().goals[0].booking.pool, "FRA");
  assert.equal(db.read().goals[0].booking.revision, 3);
});
