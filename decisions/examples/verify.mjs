// An independent full scan for the pilot. No decision helpers are used for
// selection, remaining capacity, price thresholds or restriction matching.
import { LocalDecisions, inspect, parseInspection } from "@fjell/decisions";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { seed, goal, offer } from "./setup.mjs";

function scan(s, g, now) {
  const denied = !s.policy.enabled;
  const missing = !s.policy.complete || s.policy.validUntil <= now;
  const order = s.offers
    .filter((o) => {
      if (o.region !== g.region) return false;
      for (const hold of s.holds)
        if (hold.pool === o.id && hold.from <= now && (hold.until === null || now < hold.until))
          return false;
      let free = o.gb;
      for (const { booking } of s.goals)
        if (booking.id !== g.id && booking.pool === o.id) free -= booking.gb;
      return free >= g.gb;
    })
    .sort((a, b) => a.cents - b.cents || (a.id < b.id ? -1 : 1));
  const first = order.find((o) => o.cents <= g.ceilingCents);
  const state = denied ? "revoked" : missing ? "unknown" : !first ? "unavailable" : "selected";
  const answer =
    state === "selected"
      ? { outcome: state, pool: first.id, cents: first.cents }
      : { outcome: state, pool: null, cents: null };
  return {
    answer,
    one: denied || missing ? null : (order[0]?.cents ?? null),
    two: denied || missing ? null : (order[1]?.cents ?? null),
  };
}
export function verify(steps = 256) {
  let time = 1000,
    random = 703;
  const roll = (n) => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return (random >>> 8) % n;
  };
  const select = (list) => list[roll(list.length)];
  const host = new LocalDecisions(
    "verification",
    { ...seed, goals: [...seed.goals, goal(3, 32), goal(4, 96, 1200)] },
    () => time,
  );
  const summary = {
    steps,
    comparisons: 0,
    thresholds: 0,
    approvals: 0,
    duplicateRetries: 0,
    staleAttempts: 0,
    previewRows: 0,
    unchangedRows: 0,
    cursors: 0,
  };
  function checkAll() {
    const s = host.snapshot();
    for (const row of s.goals) {
      const expected = scan(s, row.goal, time);
      assert.deepEqual(row.head.answer, expected.answer);
      assert.deepEqual(host.explain(row.head.ref).replayed, expected.answer);
      const quote = host.quote(row.goal);
      assert.deepEqual(quote.answer, expected.answer);
      assert.equal(quote.minimumCents, expected.one);
      assert.equal(quote.resilientCents, expected.two);
      summary.comparisons++;
      summary.thresholds += 2;
    }
    return s;
  }
  for (let step = 0; step < steps; step++) {
    time += 1 + roll(10);
    const s = checkAll();
    const candidates = s.goals.filter(
      (r) => r.head.intent === "reserve" && r.booking.decision !== r.head.ref.key.pk,
    );
    if (candidates.length && roll(4) === 0) {
      const { head, booking } = select(candidates);
      const id = "approved/" + step;
      const result = host.approve(head.ref, id);
      assert.equal(result.status, "applied");
      assert.equal(result.receipt.after.revision, booking.revision + 1);
      assert.equal(result.receipt.after.pool, head.answer.pool);
      const cursor = host.read().cursor;
      assert.deepEqual(host.approve(head.ref, id), { status: "replayed", receipt: result.receipt });
      assert.equal(host.read().cursor, cursor);
      summary.approvals++;
      summary.duplicateRetries++;
    } else {
      const o = select(s.offers),
        pool = o.id;
      const edits = [
        {
          kind: "offer",
          offer: offer(
            pool,
            select([32, 64, 96, 128, 256]),
            select([0, 600, 700, 800, 900, 1200]),
            o.region,
          ),
        },
        {
          kind: "request",
          goal: goal(roll(5), select([32, 64, 128]), select([600, 800, 1000, 1500])),
        },
        { kind: "grant", enabled: roll(5) !== 0 },
        {
          kind: "coverage",
          complete: roll(6) !== 0,
          validUntil: time + select([15, 60, 200, 5000]),
        },
        { kind: "hold", pool, id: roll(3), from: time - 40, until: time - 20 },
        { kind: "hold", pool, id: roll(3), from: time, until: time + 50 },
        { kind: "hold", pool, id: roll(3), from: time + 10, until: time + 25 },
      ];
      if (s.holds.length) {
        const h = select(s.holds);
        edits.push({ kind: "release", id: h.id, pool: h.pool });
      }
      const updates = [select(edits)];
      const preview = inspect(s, updates);
      assert.deepEqual(parseInspection(JSON.stringify(preview)), preview);
      assert.deepEqual(host.snapshot(), s);
      host.apply(updates, s.version);
      const next = host.snapshot();
      for (const expected of preview.rows) {
        const row = next.goals.find((g) => g.goal.id === expected.goal.id);
        assert.deepEqual(expected.after, row.head.answer);
        summary.previewRows++;
        if (expected.action === "unchanged") {
          assert.equal(expected.decision, row.head.ref.key.pk);
          summary.unchangedRows++;
        }
        if (expected.decision !== row.head.ref.key.pk) {
          const prev = s.goals.find((g) => g.goal.id === expected.goal.id);
          const rejected = host.approve(prev.head.ref, "stale/" + step + "/" + row.goal.id);
          assert(["denied", "withdrawn"].includes(rejected.status));
          assert.equal(host.read().version, next.version);
          summary.staleAttempts++;
        }
      }
    }
    checkAll();
    let more;
    do {
      const page = host.poll(summary.cursors, 3);
      for (const event of page.events) assert.equal(event.cursor, ++summary.cursors);
      more = page.more;
    } while (more);
    assert.equal(summary.cursors, host.read().cursor);
  }
  assert(summary.approvals > 0 && summary.staleAttempts > 0 && summary.unchangedRows > 0);
  return summary;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(verify(1024), null, 2));
