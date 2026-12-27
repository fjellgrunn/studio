// Two independent Node invocations share only the original request data and
// disposable servers. No receipt, booking or evaluated state crosses processes.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { StoredDecisions } from "@fjell/decisions/store";
import { seed } from "../examples/setup.mjs";

const [phase, root, namespace] = process.argv.slice(2);
assert(phase === "save" || phase === "resume");
assert.match(namespace, /^[a-f0-9-]{36}$/);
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
  test(
    phase + " " + id + " preserves one effect for parallel calls with identical IDs",
    async (t) => {
      const dir = join(root, id);
      if (phase === "save") await mkdir(dir);
      const db = await fixture(t, id, { dir, namespace, resume: phase === "resume" });
      const user = {
        scope: "restart/" + namespace + "/" + id,
        actor: "owner",
        authorize: () => true,
      };
      const host = () =>
        db.host
          ? db.host(user)
          : new StoredDecisions(db.store, user, () => Date.UTC(2030, 0, 1, 9));
      const file = join(root, id + "-request.json");
      const service = host();
      if (phase === "save") {
        const initial = await service.initialize(seed);
        const ref = initial.goals[0].head.ref;
        const requestId = "req-" + namespace;
        await writeFile(file, JSON.stringify({ ref, requestId }), { flag: "wx" });
        const results = await Promise.all([
          service.approve(ref, requestId),
          host().approve(ref, requestId),
        ]);
        assert.deepEqual(results.map((x) => x.status).sort(), ["applied", "replayed"]);
        assert.deepEqual(results[0].receipt, results[1].receipt);
        return;
      }
      const { ref, requestId } = JSON.parse(await readFile(file, "utf8"));
      const before = await service.read();
      const replies = await Promise.all(
        Array.from({ length: 3 }, () => host().approve(ref, requestId)),
      );
      assert(replies.every((r) => r.status === "replayed"));
      const original = await service.explain(ref);
      for (const r of replies) assert.deepEqual(r.receipt, original.receipt);
      assert.equal(before.goals[0].booking.revision, 2);
      assert.deepEqual(await service.read(), before);
      const page = await service.poll(0);
      assert.equal(page.events.filter((e) => e.kind === "receipt").length, 1);
      assert.equal(page.cursor, before.cursor);
    },
  );
}
