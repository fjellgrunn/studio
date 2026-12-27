import { test } from "node:test";
import assert from "node:assert/strict";
import { Frame } from "../dist/frame.js";

test("a worker resuming after both ends of a restriction processes both boundaries", () => {
  const d = Frame.initialize(
    "local",
    {
      goals: [{ id: 0, gb: 64, ceilingCents: 1000, region: "EU" }],
      offers: [
        { id: "HEL", gb: 96, cents: 700, region: "EU" },
        { id: "FRA", gb: 128, cents: 900, region: "EU" },
      ],
      complete: true,
      validUntil: 1000,
    },
    100,
  );
  const ref = d.state.goals[0].head.ref;
  const result = d.apply([{ kind: "hold", pool: "HEL", id: 0, from: 105, until: 110 }], 1);
  assert.deepEqual(result.impacts, []);
  const later = new Frame(d.state, 111);
  later.advance();
  assert.deepEqual(
    later.delta.decisions.map((x) => [
      x.evidence.effectiveAt,
      x.evidence.observedAt,
      x.answer.pool,
    ]),
    [
      [105, 111, "FRA"],
      [110, 111, "HEL"],
    ],
  );
  assert.equal(later.approve(ref, "too-late", "owner", null).status, "withdrawn");
});
