import type {
  ActiveGoal,
  State,
  Approval,
  DecisionRef,
  Memory,
  Receipt,
  Goal,
  Signal,
  Change,
  Seed,
  Preview,
  Decision,
} from "./model.js";
import {
  label,
  integer,
  object,
  check,
  stamp,
  reference,
  validateRef,
  sameRef,
  request,
  offer,
  hold,
  change,
  fresh,
  limits,
  blank,
} from "./model.js";
import { capture, changed, concern, deadline, evaluate, settled, terms } from "./evaluate.js";

function validate(s: State) {
  check(
    s.offers.length <= limits.pools &&
      s.holds.length <= limits.holds &&
      s.goals.length <= limits.goals,
    "LIMIT",
  );
  const pools = new Set(s.offers.map((o) => o.id));
  check(pools.size === s.offers.length);
  const seen = new Set<string>();
  for (const h of s.holds) {
    const token = h.pool + "/" + h.id;
    check(pools.has(h.pool) && !seen.has(token));
    seen.add(token);
  }
  check(new Set(s.goals.map((t) => t.goal.id)).size === s.goals.length);
  s.offers.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  s.holds.sort((a, b) => (a.pool === b.pool ? a.id - b.id : a.pool < b.pool ? -1 : 1));
  s.goals.sort((a, b) => a.goal.id - b.goal.id);
}
/** This frame is private to one local transaction. Throwing discards the entire frame. */
export class Frame {
  readonly delta = fresh();
  readonly state: State;
  readonly now: number;
  constructor(snapshot: State, now: number) {
    this.state = structuredClone(snapshot);
    this.now = stamp(now);
    check(this.now >= snapshot.asOf, "CLOCK");
  }
  static initialize(scope: string, seed: Seed, now: number) {
    label(scope);
    stamp(now);
    object(seed, [
      "offers",
      "goals",
      "complete",
      "validUntil",
      ...(Object.hasOwn(seed, "holds") ? ["holds"] : []),
    ]);
    check(typeof seed.complete === "boolean");
    stamp(seed.validUntil);
    check(
      Array.isArray(seed.offers) && Array.isArray(seed.goals) && Array.isArray(seed.holds ?? []),
    );
    check(
      seed.offers.length <= limits.pools &&
        seed.goals.length <= limits.goals &&
        (seed.holds ?? []).length <= limits.holds,
      "LIMIT",
    );
    seed.offers.forEach(offer);
    seed.goals.forEach(request);
    seed.holds?.forEach(hold);
    check(new Set(seed.goals.map((g) => g.id)).size === seed.goals.length);
    const f = new Frame(
      {
        scope,
        version: 0,
        sequence: 0,
        cursor: 0,
        asOf: now,
        nextBoundary: null,
        policy: { enabled: true, epoch: 1, complete: seed.complete, validUntil: seed.validUntil },
        offers: seed.offers,
        goals: [],
        holds: seed.holds ?? [],
        memories: [],
      },
      now,
    );
    f.evaluate(now, structuredClone(seed.goals));
    return f;
  }
  private emit(data: Signal) {
    this.delta.events.push({ ...data, cursor: ++this.state.cursor, at: this.now });
  }
  notify(data: Signal) {
    this.emit(data);
    this.bump();
  }
  touch() {
    this.bump();
  }
  private bump() {
    this.state.asOf = this.now;
    integer(++this.state.version, 1);
  }
  private invalidate(priors: Set<number>) {
    if (!priors.size) return;
    // Parents must already exist at insertion time. This stable ordering
    // gives a single topological pass, even for a diamond of dependencies.
    const invalid = new Set<string>();
    this.state.memories = this.state.memories.filter((m) => {
      if (m.sources.some((r) => priors.has(r.key.pk)) || m.parents.some((p) => invalid.has(p))) {
        invalid.add(m.id);
        this.delta.invalidated.push(m.id);
        this.emit({ kind: "memory", id: m.id });
        return false;
      }
      return true;
    });
  }
  private evaluate(at: number, added: Goal[] = []): Preview {
    const s = this.state;
    const diff: Preview = {
      version: s.version,
      at: this.now,
      impacts: [],
      unchanged: [],
      memories: [],
    };
    validate(s);
    check(s.goals.length + added.length <= limits.goals, "LIMIT");
    const old = new Set<number>();
    const start = this.delta.invalidated.length;
    const rows: Array<{ goal: Goal; row?: ActiveGoal }> = [
      ...s.goals.map((row) => ({ goal: row.goal, row })),
      ...added.map((goal) => ({ goal })),
    ];
    for (const { goal, row } of rows) {
      const id = goal.id;
      const booking = row?.booking ?? blank(id);
      const evidence = capture(s, goal, booking, at, this.now);
      const answer = evaluate(evidence);
      const previous = row?.head;
      const reason = previous ? changed(previous, evidence, answer) : "start";
      let current = row;
      if (reason) {
        const ref = reference(s.scope, id, ++s.sequence);
        const head: Decision = {
          ref,
          evidence,
          answer,
          intent:
            answer.pool === null
              ? "wait"
              : settled(booking, goal, answer)
                ? "satisfied"
                : "reserve",
        };
        this.delta.decisions.push(head);
        if (previous) {
          old.add(previous.ref.key.pk);
          this.delta.withdrawals.push({
            prior: previous.ref.key.pk,
            successor: ref.key.pk,
            reason,
            at: this.now,
          });
        }
        this.emit({ kind: "decision", ref, prior: previous?.ref.key.pk ?? null, reason, answer });
        if (current) current.head = head;
        else {
          current = { goal, head, booking, review: null };
          s.goals.push(current);
        }
      }
      check(current, "CORRUPT");
      const review = concern(current, evidence, answer);
      const updateReview =
        (current.review?.reason ?? null) !== review ||
        (review !== null && current.review?.decision !== booking.decision);
      if (updateReview) {
        current.review = review
          ? { decision: booking.decision!, reason: review, opened: this.now }
          : null;
        this.emit({ kind: "review", goal: id, review: current.review });
      }
      if (reason || updateReview) {
        diff.impacts.push({
          id,
          before: previous?.answer ?? null,
          after: answer,
          ref: previous?.ref ?? null,
          reason: reason ?? review ?? "available",
          action: review
            ? "review"
            : updateReview
              ? "clear"
              : !previous
                ? "open"
                : answer.pool === null
                  ? "stop"
                  : settled(booking, goal, answer)
                    ? "satisfied"
                    : "replace",
        });
      } else diff.unchanged.push(id);
    }
    this.invalidate(old);
    diff.memories = this.delta.invalidated.slice(start);
    s.nextBoundary = deadline(s.policy, s.holds, at);
    validate(s);
    this.bump();
    return diff;
  }
  /** Crossing both ends of a scheduled restriction still retires an old approval. */
  advance(through = this.now) {
    stamp(through);
    check(through <= this.now, "CLOCK");
    const s = this.state;
    while (s.nextBoundary !== null && s.nextBoundary <= through) {
      const at = s.nextBoundary;
      this.evaluate(at);
      check(s.nextBoundary === null || s.nextBoundary > at, "CORRUPT");
    }
  }
  apply(updates: Change[], expected: number, effectiveAt = this.now) {
    const s = this.state;
    integer(expected, 1);
    check(s.version === expected, "CONFLICT");
    check(
      Array.isArray(updates) && updates.length > 0 && updates.length <= limits.changes,
      "LIMIT",
    );
    const added: Goal[] = [];
    for (const data of updates) {
      change(data);
      const c = structuredClone(data);
      switch (c.kind) {
        case "offer": {
          const index = s.offers.findIndex((o) => o.id === c.offer.id);
          if (index < 0) s.offers.push(c.offer);
          else s.offers[index] = c.offer;
          break;
        }
        case "hold": {
          const { kind: _, ...h } = c;
          const i = s.holds.findIndex((r) => r.pool === h.pool && r.id === h.id);
          if (i < 0) s.holds.push(h);
          else s.holds[i] = h;
          break;
        }
        case "release": {
          const i = s.holds.findIndex((r) => r.pool === c.pool && r.id === c.id);
          check(i >= 0, "MISSING");
          s.holds.splice(i, 1);
          break;
        }
        case "coverage":
          s.policy.complete = c.complete;
          s.policy.validUntil = c.validUntil;
          break;
        case "grant":
          s.policy.enabled = c.enabled;
          integer(++s.policy.epoch, 1);
          break;
        case "request": {
          const row = s.goals.find((r) => r.goal.id === c.goal.id);
          if (row) row.goal = c.goal;
          else added.push(c.goal);
          break;
        }
      }
    }
    return this.evaluate(effectiveAt, added);
  }
  remember(memory: Memory) {
    const s = this.state;
    object(memory, ["id", "text", "sources", "parents"]);
    label(memory.id);
    check(
      typeof memory.text === "string" &&
        memory.text.length > 0 &&
        memory.text.length <= 2048 &&
        !memory.text.includes("\0"),
    );
    check(Array.isArray(memory.sources) && Array.isArray(memory.parents));
    const degree = memory.sources.length + memory.parents.length;
    check(degree > 0 && degree <= 32, "LIMIT");
    check(s.memories.length < limits.memories, "LIMIT");
    check(!s.memories.some((m) => m.id === memory.id), "CONFLICT");
    for (const ref of memory.sources) {
      validateRef(s.scope, ref);
      check(
        s.goals.some((r) => sameRef(r.head.ref, ref) && r.head.answer.pool !== null),
        "CONFLICT",
      );
    }
    for (const id of memory.parents) {
      label(id);
      check(
        s.memories.some((m) => m.id === id),
        "CONFLICT",
      );
    }
    check(
      new Set(memory.parents).size === memory.parents.length &&
        new Set(memory.sources.map((r) => r.key.pk)).size === memory.sources.length,
    );
    s.memories.push(structuredClone(memory));
    this.delta.remembered.push(structuredClone(memory));
    this.bump();
  }
  approve(ref: DecisionRef, requestId: string, actor: string, prior: Receipt | null): Approval {
    const s = this.state;
    validateRef(s.scope, ref);
    label(requestId);
    label(actor);
    const reject = (
      status: "denied" | "conflict" | "withdrawn" | "not-ready" | "already-applied",
    ): Approval => ({ status, receipt: null });
    if (!s.policy.enabled) return reject("denied");
    if (prior) {
      if (prior.actor !== actor || prior.epoch !== s.policy.epoch) return reject("denied");
      if (!sameRef(prior.ref, ref) || prior.requestId !== requestId) return reject("conflict");
      return { status: "replayed", receipt: prior };
    }
    const row = s.goals.find((r) => sameRef(r.head.ref, ref));
    if (!row) return reject("withdrawn");
    const { head, booking, goal } = row;
    if (booking.decision === ref.key.pk) return reject("already-applied");
    if (head.intent !== "reserve") return reject("not-ready");
    if (head.evidence.booking.revision !== booking.revision || !terms(head.evidence.goal, goal))
      return reject("conflict");
    const e = capture(s, goal, booking, this.now),
      answer = evaluate(e);
    if (!answer.pool || changed(head, e, answer)) return reject("withdrawn");
    const after = {
      id: goal.id,
      revision: booking.revision + 1,
      at: this.now,
      pool: answer.pool,
      gb: goal.gb,
      cents: answer.cents,
      decision: ref.key.pk,
    };
    const receipt = {
      ref: structuredClone(ref),
      requestId,
      actor,
      epoch: s.policy.epoch,
      at: this.now,
      before: booking,
      after,
      accepted: e,
    };
    row.booking = after;
    this.delta.receipts.push(receipt);
    this.emit({ kind: "receipt", ref: head.ref, revision: after.revision });
    this.evaluate(this.now); // Account for the consumed and released capacity in every other decision.
    return { status: "applied", receipt };
  }
}
