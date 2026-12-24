/** A temporary, relational SQLite catalog. Uses Schema's actual column mapping. */
import type { SqlJsStatic, Database, SqlValue } from "sql.js";
import {
  generate,
  identity,
  key,
  snapshot,
  type Domain,
  type Snapshot,
  type Key,
} from "@fjell/schema";
import type { Store } from "@fjell/bridge";

interface Mapping {
  table: string;
  key: string[];
  fields: Record<string, string>;
  refs: Record<string, string[]>;
}
const q = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const list = (xs: string[]) => xs.map(q).join(", ");
const values = (k: Key) => [k.pk, ...(k.loc ?? []).map((l) => l.lk)];
export class Catalog implements Store {
  readonly mapping: Record<string, Mapping>;
  readonly db: Database;
  private generation = 0;
  constructor(
    SQL: SqlJsStatic,
    readonly d: Domain,
    readonly scope: string,
  ) {
    this.db = new SQL.Database();
    this.mapping = generate(d).mapping as Record<string, Mapping>;
    this.db.run("PRAGMA foreign_keys=ON");
    for (const [kind, s] of Object.entries(d.items)) {
      const m = this.mapping[kind]!,
        fields: string[] = [
          "ordinal INTEGER NOT NULL UNIQUE",
          "events TEXT NOT NULL",
        ],
        constraints: string[] = [];
      const typed = (kt: string, columns: string[]) => {
        const path = [kt, ...d.items[kt]!.parents];
        columns.forEach((c, i) =>
          fields.push(
            q(c) +
              (d.items[path[i]!]!.id === "integer" ? " INTEGER" : " TEXT") +
              " NOT NULL",
          ),
        );
      };
      const link = (kt: string, cols: string[]) =>
        constraints.push(
          "FOREIGN KEY (" +
            list(cols) +
            ") REFERENCES " +
            q(this.mapping[kt]!.table) +
            " DEFERRABLE INITIALLY DEFERRED",
        );
      typed(kind, m.key);
      constraints.push("PRIMARY KEY (" + list(m.key) + ")");
      if (s.parents[0]) link(s.parents[0], m.key.slice(1));
      for (const [name, f] of Object.entries(s.fields))
        fields.push(
          q(m.fields[name]!) +
            (f.type === "string" ? " TEXT" : " INTEGER") +
            (f.nullable ? "" : " NOT NULL"),
        );
      for (const [label, kt] of Object.entries(s.refs)) {
        const cols = m.refs[label]!;
        typed(kt, cols);
        link(kt, cols);
      }
      this.db.run(
        "CREATE TABLE " +
          q(m.table) +
          " (" +
          [...fields, ...constraints].join(", ") +
          ")",
      );
    }
  }
  tableName(kt: string) {
    return this.mapping[kt]!.table;
  }
  columns(r: Snapshot) {
    const m = this.mapping[r.key.kt]!,
      out: Record<string, SqlValue> = {};
    const write = (k: Key, names: string[]) => {
      values(k).forEach((v, i) => (out[names[i]!] = v));
    };
    write(r.key, m.key);
    for (const [name, column] of Object.entries(m.fields)) {
      const v = r[name];
      out[column] = typeof v === "boolean" ? Number(v) : (v as SqlValue);
    }
    for (const [name, cols] of Object.entries(m.refs))
      write(r.refs![name]!.key, cols);
    out.events = JSON.stringify(r.events);
    return out;
  }
  /** Relational values are read back from SQLite. An Item blob is never stored. */
  private decode(kt: string, row: Record<string, SqlValue>): Snapshot {
    const m = this.mapping[kt]!,
      spec = this.d.items[kt]!;
    const readKey = (target: string, columns: string[]) => {
      const path = this.d.items[target]!.parents.map((t, i) => ({
        kt: t,
        lk: row[columns[i + 1]!]!,
      }));
      return key(this.d, {
        kt: target,
        pk: row[columns[0]!],
        ...(path.length ? { loc: path } : {}),
      });
    };
    const out: Snapshot = {
      key: readKey(kt, m.key),
      events: JSON.parse(String(row.events)),
    };
    for (const [name, column] of Object.entries(m.fields)) {
      const v = row[column];
      out[name] =
        v !== null && spec.fields[name]!.type === "boolean" ? v === 1 : v;
    }
    if (Object.keys(m.refs).length)
      out.refs = Object.fromEntries(
        Object.entries(m.refs).map(([label, cols]) => [
          label,
          { key: readKey(spec.refs[label]!, cols) },
        ]),
      );
    return out;
  }
  read() {
    const ordered: { i: number; r: Snapshot }[] = [];
    for (const [kt, m] of Object.entries(this.mapping)) {
      const stmt = this.db.prepare("SELECT * FROM " + q(m.table));
      try {
        while (stmt.step()) {
          const raw = stmt.getAsObject();
          ordered.push({ i: Number(raw.ordinal), r: this.decode(kt, raw) });
        }
      } finally {
        stmt.free();
      }
    }
    const items = ordered.sort((a, b) => a.i - b.i).map((v) => v.r);
    return {
      scope: this.scope,
      revision: String(this.generation),
      items: snapshot(this.d, items),
    };
  }
  commit(scope: string, revision: string, items: Snapshot[]) {
    if (this.scope !== scope || String(this.generation) !== revision)
      return null;
    const rows = snapshot(this.d, items);
    this.db.run("BEGIN IMMEDIATE");
    try {
      for (const m of Object.values(this.mapping))
        this.db.run("DELETE FROM " + q(m.table));
      rows.forEach((r, i) => {
        const record = { ...this.columns(r), ordinal: i },
          names = Object.keys(record);
        this.db.run(
          "INSERT INTO " +
            q(this.tableName(r.key.kt)) +
            " (" +
            list(names) +
            ") VALUES (" +
            names.map(() => "?").join(", ") +
            ")",
          Object.values(record),
        );
      });
      this.db.run("COMMIT");
      return String(++this.generation);
    } catch (e) {
      this.db.run("ROLLBACK");
      throw e;
    }
  }
  inspect(k: Key) {
    const m = this.mapping[k.kt]!,
      stmt = this.db.prepare(
        "SELECT * FROM " +
          q(m.table) +
          " WHERE " +
          m.key.map((c) => q(c) + "=?").join(" AND "),
      );
    try {
      stmt.bind(values(k));
      if (!stmt.step()) throw Error("No row");
      const raw = stmt.getAsObject();
      if (identity(this.decode(k.kt, raw).key) !== identity(k))
        throw Error("Key drift");
      delete raw.ordinal;
      return raw;
    } finally {
      stmt.free();
    }
  }
  sheet(currentClub: boolean) {
    const byToday = currentClub
      ? "JOIN fj_registration today ON today.r0_pk = reg.r0_pk AND today.f_end IS NULL"
      : "";
    const owner = currentClub ? "today" : "reg";
    const sql = `SELECT a.pk, p.f_name, ${owner}.owner1, a.f_goals, a.f_shirt
FROM fj_appearance a
JOIN fj_registration reg
  ON (reg.pk, reg.owner0, reg.owner1) =
     (a.r0_pk, a.r0_owner0, a.r0_owner1)
JOIN fj_player p ON p.pk = reg.r0_pk
${byToday}
WHERE a.owner0 = 'm42'
ORDER BY a.pk`.replace("\n\n", "\n");
    const sheet =
      this.db
        .exec(sql)[0]
        ?.values.map(([id, name, team, goals, shirt]) => ({
          id: Number(id),
          name: String(name),
          team: String(team),
          goals: Number(goals),
          shirt: Number(shirt),
        })) ?? [];
    if (sheet.length !== 6) throw Error("Incomplete match");
    return { sql, sheet };
  }
  balance() {
    return Number(
      this.db.exec(
        "SELECT coalesce(sum(" +
          q("f_amountMinor") +
          "),0) FROM fj_entry WHERE owner1='acct-7' AND f_currency='USD'",
      )[0]!.values[0]![0],
    );
  }
  close() {
    this.db.close();
  }
}
