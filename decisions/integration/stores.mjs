import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { decide } from "@fjell/decisions";
import { StoredDecisions } from "@fjell/decisions/store";
import { study, reviewStudy } from "@fjell/decisions/optimizer";
import { seed, block, goal, offer } from "../examples/setup.mjs";
import { trial } from "../tests/optimizer-fixture.mjs";

const start = Date.UTC(2030, 0, 1, 9);
const access = () => ({ scope: "lab/" + randomUUID(), actor: "owner", authorize: () => true });
const spec = {
  id: "availability",
  objective: "cheapest",
  credits: 3,
  ceilingCents: 1200,
  region: "EU",
  gb: 64,
  catalogue: seed.offers.slice(0, 3).map((row) => ({ ...row, owner: row.id + "/ops", cost: 1 })),
};
const single = {
  ...seed,
  offers: [offer("HEL", 96, 700)],
  goals: [goal(0), goal(1)],
};

for (const id of [
  "fs",
  "duckdb",
  "sqlite",
  "postgres",
  "postgresql",
  "redis",
  "mongodb",
  "firestore",
  "gcs",
]) {
  const component = ["sqlite", "postgres"].includes(id) ? "sequelize" : id;
  const { fixture } = await import("../../../lib-" + component + "/check/fixture.mjs");
  const name = id === "postgres" ? "sequelize/postgres" : id;
  const native = id === "postgresql";
  async function setup(t) {
    const db = await fixture(t, id);
    let store = db.store;
    const clock = { now: start };
    const user = access();
    const open = (identity = user, s = store) =>
      native ? db.host(identity) : new StoredDecisions(s, identity, () => clock.now);
    return {
      user,
      open,
      host: open(),
      store,
      clock,
      async restart() {
        store = await db.reopen();
        return open();
      },
    };
  }

  test(name + " recovers evidence, receipts, dependent notes and the event cursor", async (t) => {
    const { host, restart } = await setup(t);
    const s = await host.initialize(seed);
    const d = await decide(host.reader(), "reserve-storage", 0);
    assert.equal(d.answer.pool, "HEL");
    const holdPreview = await host.preview([block]);
    assert.equal(holdPreview.impacts.length, 2);
    await host.remember({ id: "source", text: "lowest price", sources: [d.key], parents: [] });
    await host.remember({ id: "summary", text: "available", sources: [], parents: ["source"] });
    await host.apply([block], (await host.read()).version);
    assert.equal((await host.approve(d.key, "old")).status, "withdrawn");
    const next = await host.current(0);
    const a = await host.approve(next.ref, "buy");
    assert.equal(a.status, "applied");
    const saved = await host.read();
    const restarted = await restart();
    assert.deepEqual(await restarted.approve(next.ref, "buy"), {
      status: "replayed",
      receipt: a.receipt,
    });
    assert.deepEqual(await restarted.read(), saved);
    const old = await restarted.explain(d.key);
    assert.equal(old.replayed.pool, "HEL");
    assert.equal(old.withdrawal.successor, next.ref.key.pk);
    assert.equal((await restarted.explain(next.ref)).receipt.after.revision, 2);
    assert.equal(saved.goals[0].booking.pool, "FRA");
    assert.equal(await restarted.recall("summary"), null);
    const chain = await restarted.memoryTrace("summary");
    assert.deepEqual(
      chain.map((x) => x.id),
      ["source", "summary"],
    );
    assert(chain.every((m) => m.retiredAt !== null));
    const events = [];
    let cursor = s.cursor;
    do {
      const page = await restarted.poll(cursor, 2);
      events.push(...page.events);
      cursor = page.cursor;
      if (!page.more) break;
    } while (cursor < saved.cursor);
    assert.equal(cursor, saved.cursor);
    assert.equal(events.filter((e) => e.kind === "receipt").length, 1);
    assert.equal(events.filter((e) => e.kind === "memory").length, 2);
    assert.deepEqual(
      events.map((e) => e.cursor),
      Array.from({ length: cursor - s.cursor }, (_, i) => i + s.cursor + 1),
    );
  });

  test(
    name + " has one winner for limited capacity and one receipt for each request ID",
    async (t) => {
      const { host, open, restart } = await setup(t);
      const initial = await host.initialize(single);
      const [a, b] = initial.goals.map((row) => row.head.ref);
      const competing = await Promise.all([host.approve(a, "first"), open().approve(b, "second")]);
      assert.deepEqual(competing.map((x) => x.status).sort(), ["applied", "withdrawn"]);
      const winner = competing.find((x) => x.status === "applied").receipt;
      const fresh = await restart();
      const retry = await fresh.approve(winner.ref, winner.requestId);
      assert.deepEqual(retry, { status: "replayed", receipt: winner });
      const state = await fresh.read();
      assert.equal(
        state.goals.reduce((sum, item) => sum + item.booking.gb, 0),
        64,
      );
      assert.equal(state.goals.filter((item) => item.booking.revision === 2).length, 1);
      assert.equal((await fresh.poll(0)).events.filter((e) => e.kind === "receipt").length, 1);
    },
  );

  test(name + " rejects stale edits, scope confusion and revoked approvals", async (t) => {
    const { host, open, user } = await setup(t);
    const initial = await host.initialize(seed);
    const ref = initial.goals[0].head.ref;
    const denied = open({ ...user, authorize: ({ operation }) => operation === "read" });
    await assert.rejects(denied.approve(ref, "denied"), { code: "DENIED" });
    await assert.rejects(host.approve({ ...ref, scope: "wrong" }, "foreign"), { code: "DENIED" });
    const other = open(access());
    await assert.rejects(other.read(), { code: "MISSING" });
    await other.initialize(seed);
    await other.apply([block], initial.version);
    assert.equal((await host.current(0)).answer.pool, "HEL");
    const raced = await Promise.allSettled([
      host.apply([block], initial.version),
      open().apply([block], initial.version),
    ]);
    assert.equal(raced.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(raced.find((r) => r.status === "rejected").reason.code, "CONFLICT");
    const d = await host.current(0);
    const approval = await host.approve(d.ref, "reserve");
    assert.equal(approval.status, "applied");
    assert.equal(
      (await open({ ...user, actor: "second" }).approve(d.ref, "reserve")).status,
      "denied",
    );
    await host.apply([{ kind: "grant", enabled: false }], (await host.read()).version);
    assert.equal((await host.approve(d.ref, "reserve")).status, "denied");
    await host.apply([{ kind: "grant", enabled: true }], (await host.read()).version);
    assert.equal((await host.approve(d.ref, "reserve")).status, "denied");
  });

  test(name + " resumes the paid question and preserves prior inquiry revisions", async (t) => {
    const { host, open, user, restart } = await setup(t);
    await host.initialize(seed);
    const first = await host.startInquiry(spec);
    const narrow = open({ ...user, authorizeQuestion: () => false });
    await assert.rejects(narrow.submit(spec.id, first.revision, { kind: "ask" }), {
      code: "DENIED",
    });
    const asked = await host.submit(spec.id, first.revision, { kind: "ask" });
    assert.equal(asked.spent, 1);
    assert.equal(asked.pending.pool, "HEL");
    const fresh = await restart();
    assert.deepEqual(await fresh.inquiry(spec.id), asked);
    assert.deepEqual(await fresh.submit(spec.id, asked.revision, { kind: "ask" }), asked);
    const reply = {
      kind: "reply",
      ticket: asked.pending,
      claim: { open: true, from: 0, until: start + 60000, revision: 1 },
    };
    const answered = await fresh.submit(spec.id, asked.revision, reply);
    assert.equal(answered.plan.answer, "HEL");
    await assert.rejects(fresh.submit(spec.id, asked.revision, reply), { code: "CONFLICT" });
    assert.deepEqual(await fresh.inquiry(spec.id, asked.revision), asked);
    await fresh.apply([{ kind: "grant", enabled: false }], (await fresh.read()).version);
    assert.equal((await fresh.inquiry(spec.id)).revoked, true);
    assert(
      (await fresh.poll(0)).events.some((e) => e.kind === "inquiry" && e.status === "revoked"),
    );
  });

  test(
    name + " stores optional plan studies and retires a recommendation when its evidence changes",
    async (t) => {
      const { host, restart } = await setup(t);
      await host.initialize(seed);
      const request = { ...trial(), validUntil: start + 60000 };
      const measured = await study(host, request);
      assert.equal(measured.recommendation, "covering");
      const next = await restart();
      assert.deepEqual(await reviewStudy(next, request.id, 1), { study: measured, retired: null });
      await next.apply([block], (await next.read()).version);
      assert.equal((await reviewStudy(next, request.id, 1)).retired.reason, "decision");
      const race = { ...trial(), epoch: 2, validUntil: start + 60000 };
      const run = race.lab.run;
      race.lab.run = async (...args) => {
        await next.apply([{ kind: "release", pool: "HEL", id: 0 }], (await next.read()).version);
        return run(...args);
      };
      await assert.rejects(study(next, race), { code: "CONFLICT" });
      await assert.rejects(reviewStudy(next, request.id, 2), { code: "MISSING" });
    },
  );

  if (native) continue; // SQL guard and database clock races have dedicated tests in lib-postgresql.
  test(name + " rechecks a newly matching hold before committing an approval", async (t) => {
    const { host, user, store, open } = await setup(t);
    const initial = await host.initialize(seed);
    let injected = false;
    const wrapper = intercept(store, async (...args) => {
      if (!injected) {
        injected = true;
        await host.apply([block], initial.version);
      }
      return store.commit(...args);
    });
    const result = await open(user, wrapper).approve(initial.goals[0].head.ref, "stale");
    assert.equal(injected, true);
    assert.equal(result.status, "withdrawn");
    assert.equal((await host.current(0)).answer.pool, "FRA");
    assert.equal((await host.read()).goals[0].booking.revision, 1);
    assert(!(await host.poll(0)).events.some((e) => e.kind === "receipt"));
  });

  test(name + " distinguishes a failed commit from a lost acknowledgement", async (t) => {
    const { host, user, store, open, restart } = await setup(t);
    const initial = await host.initialize(seed);
    const ref = initial.goals[0].head.ref;
    const fail = intercept(store, async () => {
      throw Error("before write");
    });
    await assert.rejects(open(user, fail).approve(ref, "key"), /before write/);
    assert.deepEqual(await host.read(), initial);
    const lost = intercept(store, async (...args) => {
      assert.equal(await store.commit(...args), true);
      throw Error("after write");
    });
    await assert.rejects(open(user, lost).approve(ref, "key"), /after write/);
    const next = await restart();
    assert.equal((await next.approve(ref, "key")).status, "replayed");
    assert.equal((await next.read()).goals[0].booking.revision, 2);
    assert.equal((await next.poll(0)).events.filter((e) => e.kind === "receipt").length, 1);
  });
}
function intercept(store, commit) {
  return { backend: store.backend, maxBytes: store.maxBytes, load: (s) => store.load(s), commit };
}

for (const id of ["fs", "duckdb", "gcs"]) {
  const { fixture } = await import("../../../lib-" + id + "/check/fixture.mjs");
  test(
    id + " supports an authorized historical read that cannot edit the current booking",
    async (t) => {
      const { inspectArchive } = await import("@fjell/decisions/store");
      const { store, reopen } = await fixture(t);
      const user = access();
      const host = new StoredDecisions(store, user, () => start);
      const before = await host.initialize(seed);
      if (id === "gcs") assert(await store.archive(user.scope, "first"));
      await host.apply([block], before.version);
      if (id === "gcs") assert.equal(await store.archive(user.scope, "first"), false);
      const cold = await reopen();
      const read = (scope) =>
        id === "gcs" ? cold.edition(scope, "first") : cold.revision(scope, 1);
      let attempted = false;
      await assert.rejects(
        inspectArchive({ ...user, authorize: () => false }, async () => {
          attempted = true;
        }),
        { code: "DENIED" },
      );
      assert.equal(attempted, false);
      const report = await inspectArchive(user, read);
      assert.deepEqual(report.state, before);
      assert.equal("approve" in report, false);
      assert.equal(report.state.goals[0].head.answer.pool, "HEL");
      assert.equal(
        (await new StoredDecisions(cold, user, () => start).current(0)).answer.pool,
        "FRA",
      );
    },
  );
}
