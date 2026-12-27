import { test } from "node:test";
import assert from "node:assert/strict";
import { comparePlans } from "@fjell/decisions/optimizer";
import { trial } from "./optimizer-fixture.mjs";
test("only repeated reads, a lower total cost and full parity allow a recommendation", async () => {
  const good = trial();
  await assert.rejects(
    comparePlans({ ...good, policy: { ...good.policy, extra: "not a cost" } }, 2),
    { code: "INVALID" },
  );
  const one = await comparePlans({ ...good, events: good.events.slice(0, 1) }, 1);
  assert.equal(one.trace.action, "abstain");
  const result = await comparePlans(good, 2);
  assert.equal(result.trace.generation, 0);
  assert.equal(result.proposal.kind, "covering");
  assert.equal(result.trace.trials.find((t) => t.kind === "covering").measurement.count, 4);
  for (const [override, reason] of [
    [{ answer: { records: [{ id: 1 }, { id: 0 }] } }, "parity"],
    [{ answer: { records: [{ id: 0 }] } }, "parity"],
    [{ answer: { records: [{ id: 0 }, { id: 0 }] } }, "parity"],
    [{ answer: { records: [{ id: 0 }, { id: 1 }, { id: 1 }] } }, "parity"],
    [{ answer: { records: [{ id: "0" }, { id: 1 }] } }, "parity"],
    [{ answer: { revision: 3 } }, "parity"],
    [{ answer: { cursor: "another" } }, "parity"],
    [{ ms: 100 }, "regression"],
    [{ buildMs: 20000 }, "benefit"],
  ]) {
    const bad = await comparePlans(trial(override), 1);
    assert.equal(bad.proposal, null);
    assert.equal(bad.trace.trials.find((t) => t.kind === "covering").status, reason);
  }
  await assert.rejects(comparePlans({ ...good, scope: Symbol() }, 3), { code: "DENIED" });
  await assert.rejects(comparePlans({ ...good, lab: { ...good.lab, isolated: false } }, 4), {
    code: "DENIED",
  });
});
