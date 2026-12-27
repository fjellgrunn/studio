import { test } from "node:test";
import assert from "node:assert/strict";
import { beginInquiry, advanceInquiry, plan, knownAt } from "@fjell/decisions";

const spec = {
  id: "availability",
  objective: "resilient",
  gb: 64,
  region: "EU",
  ceilingCents: 1200,
  credits: 3,
  catalogue: [
    ["AMS", 600, 3],
    ["HEL", 700, 1],
    ["FRA", 900, 1],
    ["DUB", 1200, 1],
  ].map(([id, cents, cost]) => ({ id, owner: id + "/ops", region: "EU", cents, cost, gb: 128 })),
};
function reply(q, open, until = 50, revision = 1) {
  return { kind: "reply", ticket: q, claim: { open, from: 0, until, revision } };
}
test("the same catalogue leads to different first questions and a finite spending limit", () => {
  const x = beginInquiry("tenant", spec, 0);
  assert.equal(x.plan.next, "HEL");
  assert.equal(x.plan.resolved, 10);
  assert.equal(beginInquiry("tenant", { ...spec, objective: "cheapest" }, 0).plan.next, "AMS");
  const pending = advanceInquiry(x, { kind: "ask" }, 0);
  assert.equal(pending.spent, 1);
  assert.deepEqual(advanceInquiry(pending, { kind: "ask" }, 0), pending);
  const hello = advanceInquiry(pending, reply(pending.pending, true, 5), 0);
  assert.equal(hello.plan.next, "FRA");
  assert.equal(hello.plan.cases, 8);
  const second = advanceInquiry(hello, { kind: "ask" }, 0);
  const result = advanceInquiry(second, reply(second.pending, true), 0);
  assert.equal(result.plan.answer, "yes");
  assert.equal(result.spent, 2);
  const expired = advanceInquiry(result, { kind: "tick" }, 5);
  assert.equal(expired.plan.answer, null);
  const next = advanceInquiry(expired, { kind: "ask" }, 5);
  const exhausted = advanceInquiry(next, reply(next.pending, false, 40, 2), 5);
  assert.equal(exhausted.plan.extra, 1);
  assert.deepEqual(exhausted.plan.witness, {
    focus: "DUB",
    assumptions: { AMS: false },
    open: "yes",
    closed: "no",
  });
  assert.equal(exhausted.plan.next, null);
  assert.throws(() => advanceInquiry(exhausted, { kind: "ask" }, 5));
  const funded = advanceInquiry(exhausted, { kind: "fund", amount: 1 }, 5);
  assert.equal(funded.plan.next, "DUB");
});

test("an unavailable owner blocks a claim of certainty and is not retried while the answer is valid", () => {
  const x = beginInquiry("tenant", { ...spec, objective: "cheapest", credits: 7 }, 0);
  const pending = advanceInquiry(x, { kind: "ask" }, 0);
  const held = advanceInquiry(pending, reply(pending.pending, null, 5), 0);
  assert.equal(held.plan.answer, null);
  assert.equal(held.plan.next, null);
  assert.equal(held.plan.extra, null);
  assert.equal(held.plan.witness.focus, "AMS");
  assert.equal(advanceInquiry(held, { kind: "tick" }, 5).plan.next, "AMS");
  const literal = plan([{ id: "ONE", cost: 1, cents: 0 }], "resilient", 0);
  assert.equal(literal.answer, "no");
});
test("a correction that settles the goal cancels a pending follow-up, without refunding its debit", () => {
  let state = beginInquiry("tenant", spec, 0);
  function ask(open) {
    const waiting = advanceInquiry(state, { kind: "ask" }, 0);
    state = advanceInquiry(waiting, reply(waiting.pending, open), 0);
  }
  ask(true);
  ask(false);
  const pending = advanceInquiry(state, { kind: "ask" }, 1);
  assert.equal(pending.pending.pool, "DUB");
  const prior = pending.reports.find((r) => r.ticket.pool === "FRA");
  const change = {
    kind: "correct",
    ticket: prior.ticket,
    claim: { from: 0, until: 30, open: true, revision: 2 },
  };
  const updated = advanceInquiry(pending, change, 2);
  assert.equal(updated.plan.answer, "yes");
  assert.equal(updated.pending, null);
  assert.equal(updated.spent, 3);
  assert.throws(() => knownAt(updated, 1), { code: "CLOCK" });
  assert.throws(() => advanceInquiry(updated, reply(pending.pending, true), 3), {
    code: "CONFLICT",
  });
});
