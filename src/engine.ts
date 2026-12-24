import initSqlJs, { type SqlJsStatic } from "sql.js";
import { buildSchema, graphqlSync } from "graphql";
import {
  domain,
  snapshot,
  project,
  item,
  identity,
  key,
  parent,
  generate,
  type Snapshot,
  type Domain,
  type Key,
} from "@fjell/schema";
import { facts, verify, compare, audit } from "@fjell/contracts";
import {
  pack,
  unpack,
  plan,
  advance,
  rollback,
  verify as verifyCopy,
  type Progress,
  type Plan,
} from "@fjell/bridge";
import { memory, execute, explain } from "@fjell/graph-planner";
import {
  checkout,
  edit,
  start,
  reconcile,
  type Grant,
  type State,
} from "@fjell/sync";
import { history, snapshotAt, asOf } from "@fjell/time";
import { inspect } from "@fjell/doctor";
import { Catalog } from "./catalog";
import cup from "../fixtures/cup.json";
import ledger from "../fixtures/ledger.json";
import original from "../fixtures/cup-items.json";
import transferred from "../fixtures/cup-transfer.json";
import ledgerRows from "../fixtures/ledger-items.json";
import cupContract from "../fixtures/cup-contract.json";
import ledgerContract from "../fixtures/ledger-contract.json";
import cupReaders from "../fixtures/cup-readers.json";
import ledgerReaders from "../fixtures/ledger-readers.json";
import cupQuery from "../fixtures/cup-query.json";
import ledgerQuery from "../fixtures/ledger-query.json";
import offline from "../fixtures/offline.json";
import clocks from "../fixtures/history.json";

export const startSQL = () => initSqlJs();
export type World = "cup" | "ledger";
export const data = {
  cup: {
    d: domain(cup),
    rows: original,
    contract: cupContract,
    readers: cupReaders,
    query: cupQuery,
  },
  ledger: {
    d: domain(ledger),
    rows: ledgerRows,
    contract: ledgerContract,
    readers: ledgerReaders,
    query: ledgerQuery,
  },
};
const known = [
  "2026-11-04T00:00:00.000Z",
  "2026-11-05T12:00:00.000Z",
  "2026-11-07T00:00:00.000Z",
];
const effective = [
  "2026-11-04T00:00:00.000Z",
  "2026-11-08T00:00:00.000Z",
  "2026-11-10T00:00:00.000Z",
];
export const log = history(data.ledger.d, clocks.scope, clocks.events);
export const dates = { known, effective };
export function ledgerAt(when: number, asKnown: number) {
  const actual = effective[when]!,
    belief = known[asKnown]!;
  const rows = snapshotAt(data.ledger.d, log, clocks.scope, actual, belief);
  return {
    rows,
    entry: asOf(data.ledger.d, log, clocks.scope, clocks.key, actual, belief),
  };
}
export function soccerAt(scenario: number) {
  const baseline = snapshot(
    data.cup.d,
    scenario === 0 ? original : transferred,
  );
  const rows = structuredClone(baseline);
  if (scenario === 3) {
    const apps = rows.filter((r) => r.key.kt === "appearance");
    apps[0]!.goals = 0;
    apps[1]!.goals = 1;
  }
  return { baseline, rows };
}
export function digest(db: Catalog, scenario: number) {
  const { sql, sheet } = db.sheet(scenario === 2);
  const clubs = ["harbor", "summit"];
  const scores = clubs.map((t) =>
    sheet.filter((x) => x.team === t).reduce((s, x) => s + x.goals, 0),
  );
  const answers = {
    score: clubs.map((t, i) => ["m42", t, scores[i]!]),
    scorers: sheet.map((x) => [x.id, x.name, x.team, x.goals]),
    lineup: clubs.map((t) => [t, sheet.filter((x) => x.team === t).length]),
  };
  const result = verify(data.cup.d, cupContract, answers);
  return { sheet, sql, scores, answers, result };
}
export class Journey {
  source: Catalog;
  target: Catalog;
  rows: Snapshot[];
  transfer: Plan;
  state: Progress | null = null;
  doc: ReturnType<typeof pack>;
  d: Domain;
  proof: ReturnType<typeof compare>;
  constructor(
    SQL: SqlJsStatic,
    readonly world: World,
    readonly mode = 0,
    readonly asKnown = 0,
  ) {
    this.d = data[world].d;
    const { rows, baseline } =
      world === "cup"
        ? soccerAt(mode)
        : {
            ...ledgerAt(mode, asKnown),
            baseline: snapshot(this.d, ledgerRows),
          };
    this.source = new Catalog(SQL, this.d, "demo/source");
    this.source.commit(this.source.scope, "0", rows);
    const read = this.source.read();
    this.rows = read.items;
    this.proof = compare(this.d, baseline, this.rows);
    this.doc = pack(this.d, this.rows);
    this.target = new Catalog(SQL, this.d, "demo/target");
    this.transfer = plan(
      this.d,
      unpack(this.d, JSON.parse(JSON.stringify(this.doc))),
      this.target.read(),
    );
  }
  async step() {
    this.state = await advance(
      this.transfer,
      this.target,
      this.state,
      this.world === "cup" ? 10 : 2,
    );
    return this.state;
  }
  async undo() {
    if (this.state) await rollback(this.transfer, this.target, this.state);
    this.transfer = plan(this.d, this.rows, this.target.read());
    this.state = null;
  }
  verify() {
    return verifyCopy(this.transfer, this.target.read());
  }
  selected(id: number) {
    const kt = this.world === "cup" ? "appearance" : "entry";
    const rows = this.rows.filter((r) => r.key.kt === kt);
    return rows.find((r) => r.key.pk === id) ?? rows[0]!;
  }
  lookup(k: Key) {
    const r = this.rows.find((row) => identity(k) === identity(row.key));
    if (!r) throw Error("Unresolved key");
    return r;
  }
  lineage(r: Snapshot) {
    const relation = this.world === "cup" ? "registration" : "merchant";
    const ref = r.refs![relation]!.key;
    const owner = parent(r.key)!;
    const steps = [
      { key: owner, via: "Parent" },
      { key: r.key, via: "Item" },
      { key: ref, via: "Reference" },
    ];
    if (this.world === "cup") {
      steps.push({ key: this.lookup(ref).refs!.player!.key, via: "Reference" });
    } else steps.unshift({ key: parent(owner)!, via: "Parent" });
    return steps;
  }
  shapes(row: Snapshot) {
    const instant = this.world === "cup" ? "report" : "summary";
    const projection = project(this.d, row, instant);
    const identityText = identity(row.key);
    const bytes = new TextEncoder().encode(identityText);
    const encoded = btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    const rowDef = this.d.items[row.key.kt]!;
    const { graphql: source } = generate(this.d);
    const schema = buildSchema(source);
    const argumentsText = [row.key.pk, ...(row.key.loc ?? []).map((p) => p.lk)]
      .map((v, i) => (i ? "owner" + (i - 1) : "pk") + ": " + JSON.stringify(v))
      .join(", ");
    const operation = "get_" + row.key.kt;
    const argsText = Object.keys(rowDef.fields).join(" ");
    const query =
      "query {\n  " +
      operation +
      "(" +
      argumentsText +
      ") {\n    key { kt pk loc { kt lk } }\n    " +
      argsText +
      "\n  }\n}";
    const graph = graphqlSync({
      schema,
      source: query,
      rootValue: {
        [operation]: (args: Record<string, unknown>) => {
          const k = key(this.d, {
            kt: row.key.kt,
            pk: args.pk,
            loc: rowDef.parents.map((kt, i) => ({ kt, lk: args["owner" + i] })),
          });
          return this.lookup(k);
        },
      },
    });
    if (graph.errors) throw Error("GraphQL execution failed");
    const owner = parent(row.key)!;
    const related = this.doc.roots.find(
      (n) =>
        identity(n.item.key) ===
        identity(this.world === "cup" ? owner : parent(owner)!),
    );
    const nested = (node: (typeof this.doc.roots)[number]): unknown => {
      if (identity(node.item.key) === identity(row.key)) return node;
      const children = node.children.map(nested).filter(Boolean);
      return children.length ? { item: node.item, children } : null;
    };
    return {
      item: row,
      table: this.source.tableName(row.key.kt),
      sql: this.source.inspect(row.key),
      doc: nested(related!),
      rest: "GET /" + row.key.kt + "/" + encoded + "/views/" + instant,
      projection,
      query,
      graphql: graph.data,
      identity: identityText,
    };
  }
  rejectsPartial(row: Snapshot) {
    try {
      item(
        this.d,
        project(this.d, row, this.world === "cup" ? "report" : "summary"),
      );
      return false;
    } catch {
      return true;
    }
  }
  async query(limit: number, deny: boolean, each: boolean, budget?: number) {
    const world = data[this.world],
      readers = structuredClone(world.readers);
    if (each) {
      for (const a of Object.values(readers.adapters)) a.page = "each";
    }
    const q = structuredClone(world.query);
    if ("appearances" in q.expand) q.expand.appearances.limit = limit;
    else q.expand.statements.expand.entries.limit = limit;
    const hidden = this.world === "cup" ? "player" : "merchant";
    const reader = memory(this.d, this.rows, (k) => !deny || k.kt !== hidden);
    return execute(
      this.d,
      readers,
      q,
      reader,
      budget === undefined ? {} : { calls: budget },
    );
  }
  report() {
    const w = data[this.world];
    const answers =
      this.world === "cup"
        ? digest(this.source, this.mode).answers
        : facts(this.d, this.rows, w.contract);
    // A saved project can be customized without mutating the active catalog
    // or the fixture definitions used by the next journey.
    return structuredClone({
      format: "fjell.project/1",
      domain: this.d,
      items: this.rows,
      contract: w.contract,
      answers,
      target: this.target.read(),
      graph: { readers: w.readers, query: w.query },
    });
  }
  check() {
    return inspect(this.report());
  }
  graphBudget(calls: number) {
    const w = data[this.world];
    return explain(this.d, w.readers, w.query, { calls });
  }
  contract() {
    return audit(this.d, this.rows, data[this.world].contract);
  }
  close() {
    this.source.close();
    this.target.close();
  }
}
export function edits(world: World) {
  const cup = world === "cup",
    d = data[world].d;
  const record = cup ? offline.record : ledgerRows[2]!;
  const grant: Grant = cup
    ? offline.grant
    : {
        scope: "travel/demo",
        actor: "reviewer",
        key: record.key,
        view: "summary",
        writable: ["amountMinor", "currency"],
        guards: [["amountMinor", "currency"]],
      };
  const initial = start(d, grant.scope, record);
  const copy = checkout(d, initial, grant);
  const field = cup ? "shirt" : "amountMinor";
  const requestA = edit(copy, "device-A", { [field]: cup ? 11 : -1150 }),
    requestB = edit(copy, "device-B", { [field]: cup ? 9 : -900 });
  const run = (s: State, r: typeof requestA) =>
    reconcile(d, s, r, grant, "2026-12-01T12:00:00.000Z");
  const a = run(initial, requestA),
    b = run(a.next, requestB),
    retry = run(b.next, requestA);
  const review = edit(checkout(d, b.next, grant), "reviewed", requestB.changes);
  const resolved = run(b.next, review);
  return { field, copy, initial, a, b, retry, resolved, requestA, requestB };
}
