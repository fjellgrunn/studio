import { test } from "node:test";
import assert from "node:assert/strict";
import { StoredDecisions } from "@fjell/decisions/store";
import { seed, block } from "../examples/setup.mjs";

const start = Date.UTC(2030, 0, 1, 9);
const owner = { scope: "tests/eu", actor: "host", authorize: () => true };

function fixture() {
  let token = 0;
  const table = new Map();
  const clock = { now: start };
  const storage = {
    backend: "test",
    maxBytes: 900 * 1024,
    async load(scope) {
      return table.get(scope) ?? null;
    },
    async commit(scope, expected, body) {
      if ((table.get(scope)?.token ?? null) !== expected) return false;
      table.set(scope, { token: String(++token), body });
      return true;
    },
  };
  const open = (identity = owner, store = storage) =>
    new StoredDecisions(store, identity, () => clock.now);
  return { clock, table, storage, open, host: open() };
}

test("duplicate initialize, damaged bytes and images from another scope cannot replace history", async () => {
  const { host, open, table } = fixture();
  await host.initialize(seed);
  const saved = table.get(owner.scope);
  await assert.rejects(open().initialize(seed), { code: "CONFLICT" });
  assert.equal(table.get(owner.scope), saved);
  const other = open({ ...owner, scope: "elsewhere" });
  table.set("elsewhere", saved);
  await assert.rejects(other.read(), { code: "CORRUPT" });
  for (const body of [saved.body.slice(0, -2), saved.body.replace("HEL", "XXX"), "null", "{}"]) {
    const invalid = { ...saved, body };
    table.set(owner.scope, invalid);
    await assert.rejects(open().read(), { code: "CORRUPT" });
    assert.equal(table.get(owner.scope), invalid);
  }
});

test("a store limit rejects a new image without losing a prior receipt or the cursor", async () => {
  const { host, table, storage, open } = fixture();
  const s = await host.initialize(seed);
  const ref = s.goals[0].head.ref;
  const result = await host.approve(ref, "booked");
  const before = table.get(owner.scope);
  const limited = open(owner, { ...storage, maxBytes: Buffer.byteLength(before.body) });
  const same = await limited.read();
  await assert.rejects(limited.apply([block], same.version), { code: "LIMIT" });
  assert.equal(table.get(owner.scope), before);
  assert.deepEqual(await limited.approve(ref, "booked"), {
    status: "replayed",
    receipt: result.receipt,
  });
  assert.deepEqual(await host.read(), same);
});

test("approval rechecks live rights including the original request on retry", async () => {
  const { host, storage, open } = fixture();
  const initial = await host.initialize(seed);
  const ref = initial.goals[0].head.ref;
  let checks = 0;
  const expiring = open({ ...owner, authorize: () => ++checks === 1 });
  await assert.rejects(expiring.approve(ref, "a"), { code: "DENIED" });
  assert.deepEqual(await host.read(), initial);
  let allowed = true;
  const revoked = open(
    { ...owner, authorize: () => allowed },
    {
      ...storage,
      async commit() {
        allowed = false;
        return false;
      },
    },
  );
  await assert.rejects(revoked.approve(ref, "a"), { code: "DENIED" });
  assert.deepEqual(await host.read(), initial);
  assert.equal("visit" in revoked, false);
  assert.equal("recordStudy" in revoked, false);
  assert.equal("approve" in revoked.reader(), false);
});

test("the entire guarded edit retries when the clock crosses the start of a hold", async () => {
  const { host, clock, open } = fixture();
  const initial = await host.initialize({
    ...seed,
    holds: [{ pool: "HEL", id: 0, from: start + 10, until: start + 20 }],
  });
  const ref = initial.goals[0].head.ref;
  let calls = 0;
  const slow = open({
    ...owner,
    authorize: () => {
      if (++calls === 2) clock.now = start + 10;
      return true;
    },
  });
  assert.equal((await slow.approve(ref, "late")).status, "withdrawn");
  assert.equal((await host.current(0)).answer.pool, "FRA");
  assert.equal((await host.poll(0, 20, true)).wakeInMs, 10);
  clock.now += 10;
  assert.equal((await open().current(0)).answer.pool, "HEL");
  assert.equal((await host.approve(ref, "late")).status, "withdrawn");
  assert.equal((await host.read()).goals[0].booking.revision, 1);
  clock.now = start;
  await assert.rejects(host.read(), { code: "CLOCK" });
});

test("restarting after an entire hold interval still retires old authority", async () => {
  const { host, clock, open } = fixture();
  const initial = await host.initialize({
    ...seed,
    holds: [{ pool: "HEL", id: 0, from: start + 10, until: start + 20 }],
  });
  clock.now = start + 30;
  const cold = open();
  const old = initial.goals[0].head.ref;
  assert.equal((await cold.approve(old, "late")).status, "withdrawn");
  assert.equal((await cold.current(0)).answer.pool, "HEL");
  assert.notDeepEqual((await cold.current(0)).ref, old);
  assert.equal((await cold.explain(old)).replayed.pool, "HEL");
  assert.equal((await cold.read()).goals[0].booking.revision, 1);
});

test("bounded contention terminates with no partial write or published event", async () => {
  const { host, storage, open } = fixture();
  const initial = await host.initialize(seed);
  let attempts = 0;
  const raced = open(owner, {
    ...storage,
    commit: async () => {
      attempts++;
      return false;
    },
  });
  await assert.rejects(raced.apply([block], initial.version), { code: "CONFLICT" });
  assert.equal(attempts, 12);
  assert.deepEqual(await host.read(), initial);
});

test("two uses of the same request ID charge once and replay once", async () => {
  const { host, open } = fixture();
  const initial = await host.initialize(seed);
  const ref = initial.goals[0].head.ref;
  const results = await Promise.all([host.approve(ref, "same"), open().approve(ref, "same")]);
  assert.deepEqual(results.map((x) => x.status).sort(), ["applied", "replayed"]);
  assert.deepEqual(results[0].receipt, results[1].receipt);
  const current = await host.read();
  assert.equal(current.goals[0].booking.revision, 2);
  assert.equal((await host.poll(0)).events.filter((x) => x.kind === "receipt").length, 1);
});
