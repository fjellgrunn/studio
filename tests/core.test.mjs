import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { identity, generate, snapshot } from "@fjell/schema";
import { parseJson } from "@fjell/doctor/input";
import { inspect } from "@fjell/doctor";
import {
  startSQL,
  Journey,
  edits,
  digest,
  data,
  ledgerAt,
  soccerAt,
} from "../build/engine.mjs";
const SQL = await startSQL();
function setup(t, ...args) {
  const j = new Journey(SQL, ...args);
  t.after(() => j.close());
  return j;
}
const plain = (o) => JSON.parse(JSON.stringify(o));
for (const [index, scores, failed] of [
  [0, [2, 1], []],
  [1, [2, 1], []],
  [2, [1, 2], ["score", "scorers", "lineup"]],
  [3, [2, 1], ["scorers"]],
]) {
  test("score, identities and contracts for scenario " + index, (t) => {
    const j = setup(t, "cup", index);
    const result = digest(j.source, index);
    assert.deepEqual(result.scores, scores);
    assert.equal(j.rows.length, index === 0 ? 27 : 28);
    assert.deepEqual(
      result.result.checks
        .filter((c) => !c.ok)
        .map((c) => c.name)
        .sort(),
      failed.sort(),
    );
    assert.equal(j.proof.changed, index === 3 ? 2 : 0);
    assert.equal(j.proof.ok, index !== 3);
    assert.equal(j.contract().ok, index !== 3);
    assert.equal(j.check().ok, index < 2);
    assert.equal(j.source.inspect(j.selected(0).key).r0_owner1, "harbor");
    assert.equal(result.sheet[0].team, index === 2 ? "summit" : "harbor");
    assert.deepEqual(
      j.lineage(j.selected(0)).map((s) => s.key.pk),
      ["m42", 0, 0, "p7"],
    );
    const report = inspect(parseJson(JSON.stringify(j.report())));
    assert.deepEqual(report, j.check());
    if (index === 2)
      assert.deepEqual(
        report.findings.map((f) => f.code),
        ["API_DRIFT"],
      );
  });
}
test("mutating a scenario never rewrites either fixture", () => {
  const next = soccerAt(3);
  assert.notDeepEqual(next.rows, next.baseline);
  assert.deepEqual(soccerAt(1).rows, next.baseline);
  assert.equal(soccerAt(0).rows.length, 27);
});
const dates = [
  [-3550, -3450, -3450],
  [-3200, -3200, -3200],
  [-3200, -3200, -2300],
];
dates.forEach((row, effective) =>
  row.forEach((balance, known) => {
    test("account effective " + effective + " known " + known, (t) => {
      const j = setup(t, "ledger", effective, known);
      assert.equal(j.source.balance(), balance);
      assert.equal(
        ledgerAt(effective, known).entry?.amountMinor,
        balance === -2300 ? undefined : balance + 2300,
      );
      assert.equal(j.check().ok, balance === -3550);
      assert.equal(j.selected(0).key.pk, balance === -2300 ? 1 : 0);
      assert.deepEqual(
        j.lineage(j.selected(0)).map((s) => s.key.kt),
        ["account", "statement", "entry", "merchant"],
      );
      assert.deepEqual(
        inspect(parseJson(JSON.stringify(j.report()))),
        j.check(),
      );
    });
  }),
);
for (const world of ["cup", "ledger"]) {
  test(
    world + " identities survive SQL, REST shapes, GraphQL and documents",
    (t) => {
      const j = setup(t, world, 1, 2);
      const kind = world === "cup" ? "appearance" : "entry";
      const all = j.rows.filter((row) => row.key.kt === kind);
      assert.equal(all.length, world === "cup" ? 6 : 2);
      for (const row of all) {
        const s = j.shapes(row);
        assert.equal(row.key.pk, s.sql.pk);
        assert.equal(s.item, row);
        assert.equal(s.sql.owner0, row.key.loc[0].lk);
        if (kind === "entry") assert.equal(s.sql.owner1, "acct-7");
        const [, , path, views, view] = s.rest.split("/");
        assert.equal(
          Buffer.from(path, "base64url").toString(),
          identity(row.key),
        );
        assert.equal(views, "views");
        assert.ok(
          generate(j.d).openapi.paths["/" + kind + "/{identity}/views/" + view]
            .get,
        );
        assert.equal(s.projection.view, view);
        assert.equal(j.rejectsPartial(row), true);
        const answer = plain(s.graphql)["get_" + kind];
        assert.deepEqual(answer.key, row.key);
        for (const f of Object.keys(j.d.items[kind].fields))
          assert.deepEqual(answer[f], row[f]);
        let leaf = s.doc;
        while (leaf.children.length) {
          assert.equal(leaf.children.length, 1);
          leaf = leaf.children[0];
        }
        assert.deepEqual(leaf.item, row);
      }
      assert.throws(() => j.lookup({ kt: kind, pk: 0, loc: [] }));
    },
  );
  test(
    world + " transfer, readback and restart after complete rollback",
    async (t) => {
      const j = setup(t, world);
      const revision = j.source.read();
      const sizes = [];
      while (!j.state?.complete) {
        const step = await j.step();
        sizes.push(step.count);
        assert.ok(j.check().ok);
        assert.equal(j.target.read().items.length, step.count);
        assert.equal(j.verify().ok, step.complete);
      }
      assert.deepEqual(sizes, world === "cup" ? [10, 20, 27] : [2, 4, 5]);
      assert.deepEqual(j.verify(), {
        ok: true,
        missing: 0,
        extra: 0,
        changed: 0,
      });
      assert.equal(j.check().checks.transfer.keep, j.rows.length);
      await j.undo();
      assert.equal(j.target.read().items.length, 0);
      assert.equal(j.state, null);
      assert.deepEqual(j.source.read(), revision);
      await j.step();
      await j.undo();
      assert.equal(j.target.read().items.length, 0);
      assert.deepEqual(j.source.read(), revision);
    },
  );
  test(
    world + " another writer prevents stale resume and rollback",
    async (t) => {
      const j = setup(t, world);
      await j.step();
      const a = j.target.read();
      assert.equal(j.target.commit(j.source.scope, a.revision, a.items), null);
      assert.ok(j.target.commit(a.scope, a.revision, a.items));
      assert.equal(j.target.commit(a.scope, a.revision, a.items), null);
      const b = j.target.read();
      await assert.rejects(j.step(), { code: "STALE" });
      await assert.rejects(j.undo(), { code: "STALE" });
      assert.deepEqual(j.target.read(), b);
    },
  );
  test(world + " bounded graph and independent permissions", async (t) => {
    const j = setup(t, world, 1);
    const field = world === "cup" ? "Mina Solberg" : "North Pier Books";
    await assert.rejects(j.query(1, false, false, 1), { code: "BUDGET" });
    const allowed = await j.query(1, false, false);
    assert.ok(JSON.stringify(allowed.data).includes(field));
    assert.ok(
      allowed.stats.calls <= allowed.plan.maxCalls &&
        allowed.stats.rows <= allowed.plan.maxRows,
    );
    const edges = allowed.data.edges;
    const children =
      world === "cup"
        ? edges.appearances
        : edges.statements.nodes[0].edges.entries;
    assert.equal(children.nodes.length, 1);
    assert.equal(children.nextOffset, 1);
    const hidden = await j.query(1, true, false);
    assert.ok(!JSON.stringify(hidden.data).includes(field));
    const each = await j.query(1, false, true);
    assert.deepEqual(each.data, allowed.data);
    assert.ok(each.plan.steps.some((step) => step.strategy.includes("each")));
    assert.ok(j.graphBudget(100).steps.length > 0);
    assert.throws(() => j.graphBudget(1), { code: "BUDGET" });
  });
  test(world + " device conflicts, retry, explicit review", () => {
    const { a, b, retry, resolved, initial, field } = edits(world);
    assert.equal(a.outcome.status, "applied");
    assert.deepEqual(b.outcome.conflicts, [field]);
    assert.deepEqual(b.next.record, a.next.record);
    assert.equal(retry.replayed, true);
    assert.deepEqual(retry.next, b.next);
    assert.equal(retry.next.receipts.length, 2);
    assert.equal(resolved.outcome.revision, 3);
    assert.equal(resolved.next.record[field], world === "cup" ? 9 : -900);
    assert.equal(initial.record[field], world === "cup" ? 7 : -1250);
  });
}
test("SQLite transaction abort leaves the whole prior statement intact", (t) => {
  const j = setup(t, "ledger");
  const before = j.source.read();
  j.source.db.run(
    "CREATE TRIGGER fail BEFORE INSERT ON fj_entry WHEN new.pk = 1 BEGIN SELECT RAISE(ABORT, 'stop'); END;",
  );
  assert.throws(
    () => j.source.commit(before.scope, before.revision, before.items),
    /stop/,
  );
  assert.deepEqual(j.source.read(), before);
  j.source.db.run("DROP TRIGGER fail");
  assert.equal(
    j.source.commit(before.scope, before.revision, before.items),
    "2",
  );
});
test("the same local ID under two accounts stays distinct", (t) => {
  const j = setup(t, "ledger");
  const base = j.source.read();
  const sibling = structuredClone(base.items);
  sibling[0].key.pk = "other";
  for (const row of sibling)
    for (const p of row.key.loc ?? []) if (p.kt === "account") p.lk = "other";
  const rows = [
    ...base.items,
    ...sibling.filter((s) => s.key.kt !== "merchant"),
  ];
  sibling[2].amountMinor = 100;
  const validated = snapshot(data.ledger.d, rows);
  assert.equal(j.source.commit(base.scope, base.revision, validated), "2");
  assert.equal(j.source.inspect(base.items[2].key).f_amountMinor, -1250);
  assert.equal(j.source.inspect(sibling[2].key).f_amountMinor, 100);
  assert.equal(j.source.balance(), -3550);
});
test("all eighteen native examples link to exact immutable sources", () => {
  const listings = JSON.parse(readFileSync("assets/listings.json"));
  assert.equal(Object.keys(listings).length, 6);
  for (const [component, samples] of Object.entries(listings)) {
    assert.deepEqual(Object.keys(samples).sort(), [
      "python",
      "rust",
      "typescript",
    ]);
    for (const [lang, sample] of Object.entries(samples)) {
      const prefix = lang === "typescript" ? "" : lang + "-";
      assert.equal(sample.repo, prefix + component);
      assert.match(sample.head, /^[a-f0-9]{40}$/);
      assert.match(sample.source, /fjell|\.\/dist/);
      if (!prefix)
        assert.equal(
          readFileSync(
            "node_modules/@fjell/" + component + "/" + sample.path,
            "utf8",
          ),
          sample.source,
        );
    }
  }
});
test("single document build with bundled font, credits and no external dependencies", () => {
  const html = readFileSync("dist/index.html", "utf8");
  assert.ok(
    html.includes("OFL") &&
      html.includes("sql.js authors") &&
      html.includes("GraphQL.js"),
  );
  assert.ok(html.includes("data:font/woff2;base64,"));
  assert.doesNotMatch(html, /<script[^>]*\ssrc=|@@[a-z]+@@/i);
});

test("an exported Doctor project is detached from subsequent journeys", (t) => {
  const j = setup(t, "ledger");
  const p = j.report();
  const original = structuredClone(p);
  p.domain.name = "Changed";
  p.items[0].label = "Local experiment";
  p.contract.checks[0].name = "updated";
  p.graph.query.select.length = 0;
  p.graph.readers.sources.account.fields.length = 0;
  assert.deepEqual(j.report(), original);
  const later = setup(t, "ledger");
  assert.deepEqual(later.report(), original);
});
