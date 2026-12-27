import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reassessReceipt,
  decide,
  LocalDecisions,
  explore,
  inspect,
  parseInspection,
  watch,
} from "@fjell/decisions";
import { block, seed, goal, open } from "../examples/setup.mjs";

test("approval records fresh coverage and free capacity even if the winner has not changed", () => {
  let now = 0;
  const db = new LocalDecisions("coverage", { ...seed, validUntil: 3 }, () => now);
  const ref = db.current(0).ref;
  now = 2;
  db.apply([{ kind: "coverage", complete: true, validUntil: 100 }], db.read().version);
  now = 4;
  const response = db.approve(ref, "renewed");
  assert.equal(response.status, "applied");
  const original = db.explain(ref);
  assert.equal(original.decision.evidence.policy.validUntil, 3);
  assert.equal(original.receipt.accepted.policy.validUntil, 100);
  assert.equal(original.receipt.accepted.observedAt, 4);
  assert.equal(original.receipt.accepted.booking.revision, 1);
  assert.deepEqual(response.receipt, original.receipt);
});
test("simulation prices a larger request and multiple outages without issuing keys or writes", () => {
  const db = open(),
    s = db.read();
  const x = explore(s, goal(0), { changes: [block] });
  assert.equal(x.answer.pool, "FRA");
  assert.equal(x.resilientCents, 1200);
  assert.equal(x.extraCents, 200);
  const pair = explore(s, goal(0, 128, 1200), { without: ["HEL", "FRA"] });
  assert.equal(pair.answer.pool, "DUB");
  assert.equal(pair.resilientCents, null);
  assert.equal(pair.sufficesAfterOneLoss, false);
  assert(!("ref" in pair));
  assert.deepEqual(db.read(), s);
  assert.throws(() => explore(s, goal(0), { without: ["IAD"] }), { code: "MISSING" });
  assert.throws(() => explore(s, goal(0), { without: ["HEL", "HEL"] }), { code: "INVALID" });
});
test("comparison files carry no authority and the parser rejects extra fields, oversized data and duplicate keys", () => {
  const db = open();
  db.remember({ id: "internal", text: "private note", sources: [db.current(0).ref], parents: [] });
  const result = inspect(db.read(), [block]);
  const data = JSON.stringify(result);
  assert(!/private note|internal|actor|scope|ref|epoch|policy/.test(data));
  assert.equal(result.affectedMemories, 1);
  assert.deepEqual(parseInspection(data), result);
  for (const fail of [
    { scope: "another" },
    { rows: [...result.rows, result.rows[0]] },
    { rows: [{ ...result.rows[0], action: "toString" }] },
    { rows: [{ ...result.rows[0], after: { outcome: "selected", pool: "<tag>", cents: 0 } }] },
    { rows: [{ ...result.rows[0], decision: null }] },
    { rows: [{ ...result.rows[0], booking: { revision: 1, pool: "HEL", cents: 700 } }] },
  ]) {
    assert.throws(() => parseInspection(JSON.stringify({ ...result, ...fail })));
  }
  assert.throws(() => parseInspection(" ".repeat(262145)), { code: "LIMIT" });
  assert.throws(() => parseInspection("["), { code: "INVALID" });
});
test("a subscriber resumes from a cursor, filters other decisions and aborts an idle wait", async () => {
  const db = open(),
    first = await decide(db.reader(), "reserve-storage", 0);
  const after = db.read().cursor;
  db.apply([block], db.read().version);
  const ac = new AbortController();
  const stream = first.watch({ after, signal: ac.signal, intervalMs: 60000, limit: 1 });
  const { value: e } = await stream.next();
  assert.equal(e.prior, first.key.key.pk);
  assert.equal(e.answer.pool, "FRA");
  const waiting = stream.next();
  setImmediate(() => ac.abort());
  assert((await waiting).done);
  const all = watch(db.reader(), { after: e.cursor, signal: new AbortController().signal });
  assert.equal((await all.next()).value.ref.key.loc[0].lk, 1);
  await all.return();
  assert.throws(() => db.poll(1e6), { code: "CURSOR" });
});
test("references with missing locations or foreign key fields cannot be approved", () => {
  const db = open(),
    d = db.current(0),
    s = db.read();
  for (const key of [
    { ...d.ref.key, loc: [] },
    { ...d.ref.key, extra: 0 },
    { ...d.ref.key, loc: [{ kt: "reservation", lk: "0" }] },
  ]) {
    assert.throws(() => db.approve({ ...d.ref, key }, "no"), { code: "INVALID" });
  }
  assert.deepEqual(db.read(), s);
});

test("a scheduled expiry wakes a local decision handle before its poll interval", async () => {
  const until = Date.now() + 220;
  const host = new LocalDecisions("timer", { ...seed, validUntil: until });
  const handle = await decide(host.reader(), "reserve-storage", 0);
  const state = host.read();
  const page = host.poll(0, 50, true);
  assert(page.wakeInMs > 0 && page.wakeInMs <= 220);
  const controller = new AbortController(),
    stop = setTimeout(() => controller.abort(), 3000);
  try {
    const live = handle.watch({
      after: state.cursor,
      intervalMs: 60000,
      signal: controller.signal,
    });
    const event = await live.next();
    assert.equal(event.done, false);
    assert.equal(event.value.reason, "expiry");
    assert.equal(event.value.answer.outcome, "unknown");
    assert.equal(host.approve(handle.key, "expired").status, "withdrawn");
    assert.deepEqual(await handle.missingEvidence(), { kind: "coverage", goal: 0, through: until });
    await live.return();
  } finally {
    clearTimeout(stop);
    controller.abort();
  }
});

test("a late correction covering the approval retires the old conclusion while keeping a still-usable pool", () => {
  let now = 100;
  const host = new LocalDecisions("late", seed, () => now);
  const first = host.current(0);
  host.remember({ id: "prior", text: "HEL", sources: [first.ref], parents: [] });
  now = 120;
  const receipt = host.approve(first.ref, "original").receipt;
  now = 300;
  const backdated = { ...block, from: 90, until: 150 };
  const diff = host.preview([backdated]);
  assert.equal(diff.impacts[0].action, "review");
  assert.equal(diff.impacts[0].reason, "correction");
  host.apply([backdated], diff.version);
  const after = host.read();
  assert.equal(after.goals[0].review.reason, "correction");
  assert.equal(after.goals[0].booking.revision, 2);
  assert.equal(after.goals[0].head.answer.pool, "HEL");
  assert.notEqual(after.goals[0].head.ref.key.pk, first.ref.key.pk);
  assert.equal(host.recall("prior"), null);
  const report = reassessReceipt(receipt, after);
  assert.equal(report.recorded.pool, "HEL");
  assert.equal(report.corrected.pool, "FRA");
  assert.equal(report.needsReview, true);
  assert.equal(report.approvedAt, 120);
  assert.equal(report.knownAt, 300);
  assert.equal(host.explain(first.ref).replayed.pool, "HEL");
  assert.deepEqual(host.explain(first.ref).receipt, receipt);
  assert.equal(host.approve(first.ref, "original").status, "replayed");
  assert.throws(() => reassessReceipt(receipt, { ...after, scope: "other" }), { code: "DENIED" });
  host.apply([{ kind: "release", pool: "HEL", id: 0 }], after.version);
  assert.equal(host.read().goals[0].review, null);
});
test("an expired hold between decision and booking dates changes neither endpoint", () => {
  let now = 100;
  const host = new LocalDecisions("between", seed, () => now);
  const first = host.current(0);
  now = 200;
  const receipt = host.approve(first.ref, "original").receipt;
  now = 300;
  host.apply([{ ...block, from: 101, until: 200 }], host.read().version);
  const s = host.read();
  assert.equal(s.goals[0].review, null);
  assert.equal(reassessReceipt(receipt, s).needsReview, false);
  assert.deepEqual(s.goals[0].head, first);
});

test("a retired derived note has a topological explanation without retaining its prose in the trace", () => {
  const host = open(),
    first = host.current(0).ref;
  for (const [id, parents] of [
    ["one", []],
    ["two", ["one"]],
    ["three", ["one"]],
    ["four", ["two", "three"]],
  ]) {
    host.remember({ id, parents, text: "private", sources: parents.length ? [] : [first] });
  }
  const fresh = host.memoryTrace("four");
  assert(fresh.every((m) => m.retiredAt === null));
  host.apply([block], host.read().version);
  const trace = host.memoryTrace("four");
  assert.deepEqual(
    trace.map((n) => n.id),
    ["one", "two", "three", "four"],
  );
  assert(trace.every((n) => n.retiredAt !== null && n.retiredAt >= n.recordedAt));
  assert.equal(host.recall("four"), null);
  assert(!JSON.stringify(trace).includes("private"));
  assert.deepEqual(trace[0].sources, [first]);
  trace[0].sources.length = 0;
  assert.deepEqual(host.memoryTrace("four")[0].sources, [first]);
  assert.throws(() => host.memoryTrace("not-found"), { code: "MISSING" });
});
