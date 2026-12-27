import { test } from "node:test";
import assert from "node:assert/strict";
import { session, scenarios } from "../build/decisions.mjs";

test("staging a hold separates a replacement, an unavailable request and an unaffected request", () => {
  const demo = session();
  const before = demo.read();
  const change = scenarios.block();
  const staged = demo.preview(change);
  assert.equal(staged.impacts.find((x) => x.id === 0).after.pool, "FRA");
  assert.equal(staged.impacts.find((x) => x.id === 1).after.outcome, "unavailable");
  assert(staged.unchanged.includes(2));
  assert.deepEqual(demo.read(), before);
  const ref = before.goals[0].head.ref;
  assert.equal(ref.key.loc[0].lk, 0);
  demo.apply(change, staged.version);
  assert.equal(demo.approve(ref, "old").status, "withdrawn");
  assert.equal(demo.read().goals[0].booking.pool, null);
});
