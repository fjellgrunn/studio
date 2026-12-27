import { active, check, label, sameRef } from "./model.js";
import type {
  Seed,
  State,
  Memory,
  Decision,
  DecisionRef,
  Notice,
  Receipt,
  Change,
  MemoryLink,
  Invalidation,
  Goal,
  Explanation,
} from "./model.js";
import { Frame } from "./frame.js";
import {
  findMemory,
  page,
  preview,
  reader,
  validExplanation,
  without,
  type Inspector,
} from "./api.js";
import { quote, replay } from "./evaluate.js";

/** In-process adapter for Studio, deterministic testing and isolated previews. */
export class LocalDecisions implements Inspector {
  #snapshot!: State;
  #decisions = new Map<number, Decision>();
  #receipts = new Map<string, Receipt>();
  #booked = new Map<number, Receipt>();
  #retired = new Map<number, Invalidation>();
  #archive = new Map<string, MemoryLink>();
  #events: Notice[] = [];
  #clock: () => number;
  #actor: string;
  constructor(scope: string, seed: Seed, clock: () => number = Date.now, actor = "local-owner") {
    label(actor);
    this.#actor = actor;
    this.#clock = clock;
    this.#commit(Frame.initialize(scope, seed, clock()));
  }
  #commit(f: Frame) {
    const d = f.delta;
    for (const m of d.remembered) check(!this.#archive.has(m.id), "CONFLICT");
    this.#snapshot = f.state;
    for (const row of d.decisions) this.#decisions.set(row.ref.key.pk, row);
    for (const w of d.withdrawals) this.#retired.set(w.prior, w);
    for (const r of d.receipts) {
      this.#receipts.set(r.requestId, r);
      this.#booked.set(r.ref.key.pk, r);
    }
    for (const { id, sources, parents } of d.remembered) {
      this.#archive.set(id, { id, sources, parents, recordedAt: f.now, retiredAt: null });
    }
    for (const id of d.invalidated) this.#archive.get(id)!.retiredAt = f.now;
    for (const e of d.events) this.#events.push(e);
  }
  #visit<T>(op: (f: Frame) => T): T {
    const f = new Frame(this.#snapshot, this.#clock());
    f.advance();
    const result = structuredClone(op(f));
    if (f.state.version !== this.#snapshot.version) this.#commit(f);
    return result;
  }
  reader() {
    return reader(this);
  }
  read() {
    return this.#visit((f) => f.state);
  }
  /** Return the current observation time even if no stored row changed. */
  snapshot() {
    return this.#visit((f) => ({ ...f.state, asOf: f.now }));
  }
  current(id: number) {
    return this.#visit((f) => active(f.state, id).head);
  }
  preview(changes: Change[]) {
    return this.#visit((f) => preview(f.state, f.now, changes));
  }
  apply(changes: Change[], expected: number) {
    return this.#visit((f) => f.apply(changes, expected));
  }
  quote(goal: Goal) {
    return this.#visit((f) => quote(f.state, goal, f.now));
  }
  without(id: number, pool: string) {
    return this.#visit((f) => without(f.state, id, pool, f.now));
  }
  approve(ref: DecisionRef, requestId: string) {
    return this.#visit((f) =>
      f.approve(ref, requestId, this.#actor, this.#receipts.get(requestId) ?? null),
    );
  }
  remember(memory: Memory) {
    this.#visit((f) => f.remember(memory));
  }
  recall(id: string) {
    return this.#visit((f) => findMemory(f.state, id));
  }
  memoryTrace(id: string): MemoryLink[] {
    label(id);
    return this.#visit((f) => {
      check(this.#archive.has(id), "MISSING");
      const selected = new Set([id]);
      const links: MemoryLink[] = [];
      const retired = new Set(f.delta.invalidated);
      for (const entry of Array.from(this.#archive.values()).reverse()) {
        if (!selected.has(entry.id)) continue;
        for (const parent of entry.parents) selected.add(parent);
        links.push(retired.has(entry.id) ? { ...entry, retiredAt: f.now } : entry);
      }
      return links.reverse();
    });
  }
  explain(ref: DecisionRef): Explanation {
    return this.#visit((f) => {
      validExplanation(f.state, ref);
      const id = ref.key.pk;
      const decision =
        this.#decisions.get(id) ?? f.delta.decisions.find((d) => d.ref.key.pk === id);
      check(decision && sameRef(decision.ref, ref), "MISSING");
      return {
        decision,
        replayed: replay(decision),
        receipt: this.#booked.get(id) ?? null,
        withdrawal:
          this.#retired.get(id) ?? f.delta.withdrawals.find((w) => w.prior === id) ?? null,
      };
    });
  }
  poll(after: number, limit = 50, schedule = false) {
    return this.#visit((f) => {
      const records = this.#events.slice(after, after + limit);
      if (records.length < limit)
        records.push(
          ...f.delta.events.filter((e) => e.cursor > after).slice(0, limit - records.length),
        );
      const deadline = f.state.nextBoundary;
      return page(
        after,
        limit,
        f.state.cursor,
        records,
        schedule && deadline !== null ? deadline - f.now : undefined,
      );
    });
  }
}
