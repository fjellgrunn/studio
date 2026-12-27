import type {
  Change,
  DecisionRef,
  Explanation,
  Goal,
  Invalidation,
  Memory,
  MemoryLink,
  Notice,
  Receipt,
  Seed,
  State,
  Decision,
} from "./model.js";
import { active, check, integer, label, limits, sameRef } from "./model.js";
import type { Frame } from "./frame.js";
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
import {
  beginInquiry,
  advanceInquiry,
  type Inquiry,
  type InquirySpec,
  type Instruction,
  type Question,
} from "./inquiry.js";
export type Operation =
  | "initialize"
  | "read"
  | "change"
  | "approve"
  | "remember"
  | "inquire"
  | "fund"
  | "evidence"
  | "study";
export interface Disclosure {
  scope: string;
  actor: string;
  operation: "inquire" | "evidence";
  ticket: Question;
}
export interface Access {
  scope: string;
  actor: string;
  /** Optionally narrow a scope-wide permission to an exact owner, purpose and subject. */
  authorizeQuestion?: (request: Disclosure) => boolean | Promise<boolean>;
  /** Recheck current scope permissions on each attempt. */
  authorize: (request: {
    scope: string;
    actor: string;
    operation: Operation;
  }) => boolean | Promise<boolean>;
}

type Maybe<T> = T | Promise<T>;
/** Storage only needs the fields that determine validity and wakeups. The
 * optional optimizer binding supplies the full policy and measurement types. */
export interface StudyHeader {
  id: string;
  epoch: number;
  ref: DecisionRef;
  bookingRevision: number;
  validUntil: number;
  recommendation: string | null;
  trace: { action: string };
}
export interface ArchivedStudy {
  study: StudyHeader;
  retired: {
    at: number;
    reason: "decision" | "booking" | "expired" | "workload" | "superseded";
  } | null;
}
export interface History {
  inquiry(id: string, revision?: number): Maybe<Inquiry>;
  saveInquiry(next: Inquiry, previous?: Inquiry): Maybe<void>;
  receipt(requestId: string): Maybe<Receipt | null>;
  memoryExists(id: string): Maybe<boolean>;
  ancestors(id: string): Maybe<MemoryLink[]>;
  original(
    id: number,
  ): Maybe<
    { decision: Decision; withdrawal: Invalidation | null; receipt: Receipt | null } | undefined
  >;
  events(after: number, limit: number): Maybe<Notice[]>;
  wakeAt(): Maybe<number | null>;
  storeStudy(study: StudyHeader): Maybe<void>;
  reviewStudy(id: string, epoch: number): Maybe<ArchivedStudy>;
  withdrawStudy(id: string, epoch: number): Maybe<void>;
}
export type Work<T> = (history: History, frame: Frame) => Maybe<T>;

export function reportInquiry(f: Frame, after: Inquiry, before?: Inquiry) {
  // Only wake on a meaningful change. An extra intermediate answer can
  // modify the plan without changing the conclusion or owner action.
  const outcome = (s: Inquiry): "revoked" | "answered" | "working" | "unavailable" | "funding" =>
    s.revoked
      ? "revoked"
      : s.plan.answer !== null
        ? "answered"
        : s.pending || s.plan.next
          ? "working"
          : s.plan.extra === null
            ? "unavailable"
            : "funding";
  const id = after.spec.id;
  if (!before || before.plan.answer !== after.plan.answer || outcome(before) !== outcome(after)) {
    f.notify({ kind: "inquiry", id, status: outcome(after), answer: after.plan.answer });
  } else f.touch();
}

export function retirement(f: Frame, study: StudyHeader) {
  const row = active(f.state, study.ref.key.loc[0].lk);
  if (study.validUntil <= f.now) return "expired";
  if (!sameRef(row.head.ref, study.ref)) return "decision";
  if (row.booking.revision !== study.bookingRevision) return "booking";
  return null;
}

export interface Principal {
  readonly actor: string;
  readonly scope: string;
  permission(operation: Operation): Promise<void>;
}
export interface Repository {
  initialize(who: Principal, seed: Seed): Promise<State>;
  visit<T>(
    who: Principal,
    operation: Operation,
    work: Work<T>,
    source: Change[] | null,
  ): Promise<T>;
}

interface StudyAccess {
  base(
    goalId: number,
    validUntil: number,
  ): Promise<{ ref: DecisionRef; version: number; booking: number; coverage: number }>;
  save<T extends StudyHeader>(input: T, expected: number): Promise<T & { observedAt: number }>;
}
// Only the optional optimizer binding imports this link, via its private module
// path. The public host and read-only tools never accept a supplied report.
export const studyAccess = new WeakMap<DecisionHost, StudyAccess>();

/** Only the host gets this interface. Hand a caller reader() for observations. */
export abstract class DecisionHost implements Inspector {
  readonly #access: Readonly<Access>;
  readonly #principal: Principal;
  readonly #repository: Repository;
  protected constructor(access: Access, repository: Repository) {
    const { scope, actor, authorize, authorizeQuestion } = access;
    label(scope);
    label(actor);
    check(typeof authorize === "function");
    if (authorizeQuestion !== undefined) check(typeof authorizeQuestion === "function");
    this.#access = Object.freeze({
      scope,
      actor,
      authorize,
      ...(authorizeQuestion ? { authorizeQuestion } : {}),
    });
    this.#principal = Object.freeze({
      scope,
      actor,
      async permission(operation: Operation) {
        check((await authorize({ scope, actor, operation })) === true, "DENIED");
      },
    });
    this.#repository = repository;
    studyAccess.set(this, { base: this.#studyBase.bind(this), save: this.#recordStudy.bind(this) });
  }
  async initialize(seed: Seed) {
    return this.#repository.initialize(this.#principal, structuredClone(seed));
  }
  #visit<T>(operation: Operation, work: Work<T>, source: Change[] | null = null) {
    return this.#repository.visit(this.#principal, operation, work, source);
  }

  /** Bind a measurement to the exact live proposal before leaving the transaction. */
  #studyBase(goalId: number, validUntil: number) {
    return this.#visit("study", (_, f) => {
      const goal = active(f.state, goalId);
      check(goal.head.answer.pool !== null, "DENIED");
      check(validUntil > f.now, "EXPIRED");
      return {
        ref: goal.head.ref,
        version: f.state.version,
        booking: goal.booking.revision,
        coverage: f.state.policy.validUntil,
      };
    });
  }

  #recordStudy<T extends StudyHeader>(input: T, expected: number) {
    const study = structuredClone(input);
    return this.#visit("study", async (db, f) => {
      check(f.state.version === expected, "CONFLICT");
      label(study.id);
      integer(study.epoch, 1);
      check(study.validUntil > f.now && study.validUntil <= f.state.policy.validUntil, "EXPIRED");
      check(retirement(f, study) === null, "CONFLICT");
      const report = { ...study, observedAt: f.now };
      await db.storeStudy(report);
      return report;
    });
  }

  reviewStudy(id: string, epoch: number) {
    return this.#visit("study", (db) => {
      label(id);
      integer(epoch, 1);
      return db.reviewStudy(id, epoch);
    });
  }
  withdrawStudy(id: string, epoch: number) {
    return this.#visit("study", (db) => {
      label(id);
      integer(epoch, 1);
      return db.withdrawStudy(id, epoch);
    });
  }
  startInquiry(spec: InquirySpec) {
    const input = structuredClone(spec);
    return this.#visit("fund", async (db, f) => {
      check(f.state.policy.enabled, "DENIED");
      const initial = beginInquiry(f.state.scope, input, f.now, f.state.policy.epoch);
      await db.saveInquiry(initial);
      return initial;
    });
  }
  inquiry(id: string, revision?: number) {
    if (revision !== undefined) integer(revision, 1);
    return this.#visit("read", (db) => db.inquiry(id, revision));
  }
  submit(id: string, revision: number, command: Instruction) {
    const input = structuredClone(command);
    integer(revision, 1);
    return this.#visit(
      input.kind === "fund"
        ? "fund"
        : input.kind === "correct" || input.kind === "reply"
          ? "evidence"
          : "inquire",
      async (db, f) => {
        check(f.state.policy.enabled, "DENIED");
        const previous = await db.inquiry(id);
        check(previous.revision === revision, "CONFLICT");
        const next = advanceInquiry(previous, input, f.now, f.state.policy.epoch);
        const ticket =
          input.kind === "ask"
            ? next.pending
            : input.kind === "reply" || input.kind === "correct"
              ? input.ticket
              : null;
        const { scope, actor, authorizeQuestion } = this.#access;
        if (ticket && authorizeQuestion) {
          check(
            (await authorizeQuestion({
              scope,
              actor,
              operation: input.kind === "ask" ? "inquire" : "evidence",
              ticket: structuredClone(ticket),
            })) === true,
            "DENIED",
          );
        }
        await db.saveInquiry(next, previous);
        return next;
      },
    );
  }
  reader() {
    return reader(this);
  }
  read(): Promise<State> {
    return this.#visit("read", (_, f) => f.state);
  }
  snapshot(): Promise<State> {
    return this.#visit("read", (_, f) => ({ ...f.state, asOf: f.now }));
  }
  current(id: number) {
    return this.#visit("read", (_, f) => active(f.state, id).head);
  }
  preview(changes: Change[]) {
    const input = structuredClone(changes);
    return this.#visit("read", (_, f) => preview(f.state, f.now, input));
  }
  apply(changes: Change[], expected: number) {
    const input = structuredClone(changes);
    return this.#visit("change", (_, f) => f.apply(input, expected), input);
  }
  quote(goal: Goal) {
    const input = structuredClone(goal);
    return this.#visit("read", (_, f) => quote(f.state, input, f.now));
  }
  without(id: number, pool: string) {
    return this.#visit("read", (_, f) => without(f.state, id, pool, f.now));
  }

  approve(ref: DecisionRef, requestId: string) {
    const input = structuredClone(ref);
    return this.#visit("approve", async (db, f) => {
      label(requestId);
      return f.approve(input, requestId, this.#access.actor, await db.receipt(requestId));
    });
  }
  remember(memory: Memory) {
    const input = structuredClone(memory);
    return this.#visit("remember", async (db, f) => {
      f.remember(input);
      check(!(await db.memoryExists(input.id)), "CONFLICT");
    });
  }
  recall(id: string) {
    return this.#visit("read", (_, f) => findMemory(f.state, id));
  }
  memoryTrace(id: string): Promise<MemoryLink[]> {
    label(id);
    return this.#visit("read", async (db, f) => {
      const trace = await db.ancestors(id);
      check(trace.length > 0, "MISSING");
      const retired = new Set(f.delta.invalidated);
      for (const link of trace) if (retired.has(link.id)) link.retiredAt = f.now;
      return trace;
    });
  }
  explain(ref: DecisionRef): Promise<Explanation> {
    const input = structuredClone(ref);
    return this.#visit("read", async (db, f) => {
      validExplanation(f.state, input);
      const id = input.key.pk;
      const stored = await db.original(id);
      const decision = stored?.decision ?? f.delta.decisions.find((row) => row.ref.key.pk === id);
      check(decision && sameRef(decision.ref, input), "MISSING");
      return {
        decision,
        replayed: replay(decision),
        receipt: stored?.receipt ?? null,
        withdrawal: stored?.withdrawal ?? f.delta.withdrawals.find((w) => w.prior === id) ?? null,
      };
    });
  }
  poll(after: number, limit = 50, schedule = false) {
    return this.#visit("read", async (db, f) => {
      integer(after);
      integer(limit, 1, limits.page);
      const notices = await db.events(after, limit);
      if (notices.length < limit)
        notices.push(
          ...f.delta.events.filter((e) => e.cursor > after).slice(0, limit - notices.length),
        );
      const at = schedule ? await db.wakeAt() : null;
      return page(
        after,
        limit,
        f.state.cursor,
        notices,
        at === null ? undefined : Math.max(0, at - f.now),
      );
    });
  }
}
