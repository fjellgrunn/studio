import { domain, key, identity } from "@fjell/schema";

/** All money is integer cents per month. Time is Unix milliseconds, [from, until). */
export interface Offer {
  id: string;
  region: string;
  gb: number;
  cents: number;
}
export interface Goal {
  id: number;
  region: string;
  gb: number;
  ceilingCents: number;
}
export interface Hold {
  pool: string;
  id: number;
  from: number;
  until: number | null;
}
export interface Seed {
  offers: Offer[];
  goals: Goal[];
  holds?: Hold[];
  complete: boolean;
  validUntil: number;
}
export type Change =
  | { kind: "offer"; offer: Offer }
  | ({ kind: "hold" } & Hold)
  | { kind: "release"; pool: string; id: number }
  | { kind: "coverage"; complete: boolean; validUntil: number }
  | { kind: "grant"; enabled: boolean }
  | { kind: "request"; goal: Goal };
export interface DecisionKey {
  kt: "decision";
  pk: number;
  loc: [{ kt: "reservation"; lk: number }];
}
export interface DecisionRef {
  scope: string;
  key: DecisionKey;
}
export interface Policy {
  enabled: boolean;
  epoch: number;
  complete: boolean;
  validUntil: number;
}
export type Verdict = "region" | "capacity" | "price" | "hold" | "unknown" | "eligible";
export interface Candidate extends Offer {
  available: number;
  verdict: Verdict;
  blocks: number[];
}
export type Answer =
  | { outcome: "selected"; pool: string; cents: number }
  | { outcome: "unavailable" | "unknown" | "revoked"; pool: null; cents: null };
export interface Booking {
  id: number;
  revision: number;
  at: number | null;
  pool: string | null;
  gb: number;
  cents: number;
  decision: number | null;
}
export interface Evidence {
  observedAt: number;
  effectiveAt: number;
  policy: Policy;
  goal: Goal;
  booking: Booking;
  candidates: Candidate[];
  holds: Hold[];
  nextBoundary: number | null;
  order: ["cents", "id"];
  rules: "reserve-storage/1";
}
export interface Decision {
  ref: DecisionRef;
  evidence: Evidence;
  answer: Answer;
  intent: "reserve" | "satisfied" | "wait";
}
export type Reason =
  | "start"
  | "grant"
  | "coverage"
  | "expiry"
  | "request"
  | "capacity"
  | "price"
  | "hold"
  | "region"
  | "outbid"
  | "available"
  | "target"
  | "correction";
export interface Review {
  decision: number;
  reason: Reason;
  opened: number;
}
export interface ActiveGoal {
  goal: Goal;
  head: Decision;
  booking: Booking;
  review: Review | null;
}
export interface Memory {
  id: string;
  text: string;
  sources: DecisionRef[];
  parents: string[];
}
export interface MemoryLink {
  id: string;
  parents: string[];
  sources: DecisionRef[];
  recordedAt: number;
  retiredAt: number | null;
}
export interface Invalidation {
  prior: number;
  successor: number;
  reason: Reason;
  at: number;
}
export interface Receipt {
  requestId: string;
  actor: string;
  ref: DecisionRef;
  epoch: number;
  at: number;
  before: Booking;
  after: Booking;
  accepted: Evidence;
}
export type Approval =
  | { status: "applied" | "replayed"; receipt: Receipt }
  | {
      status: "denied" | "not-ready" | "withdrawn" | "conflict" | "already-applied";
      receipt: null;
    };
export type Signal =
  | { kind: "decision"; ref: DecisionRef; prior: number | null; reason: Reason; answer: Answer }
  | { kind: "review"; goal: number; review: Review | null }
  | { kind: "receipt"; ref: DecisionRef; revision: number }
  | { kind: "memory"; id: string }
  | {
      kind: "study";
      id: string;
      epoch: number;
      status: "retired" | "recommended" | "abstained" | "aborted";
    }
  | {
      kind: "inquiry";
      id: string;
      status: "revoked" | "answered" | "working" | "unavailable" | "funding";
      answer: string | null;
    };
export type Notice = Signal & { cursor: number; at: number };
export interface Page {
  after: number;
  events: Notice[];
  cursor: number;
  more: boolean;
  wakeInMs?: number;
}
export interface State {
  scope: string;
  version: number;
  sequence: number;
  cursor: number;
  asOf: number;
  policy: Policy;
  offers: Offer[];
  holds: Hold[];
  goals: ActiveGoal[];
  memories: Memory[];
  nextBoundary: number | null;
}
export interface Impact {
  id: number;
  before: Answer | null;
  after: Answer;
  reason: Reason;
  action: "open" | "replace" | "stop" | "review" | "clear" | "satisfied";
  ref: DecisionRef | null;
}
export interface Preview {
  version: number;
  at: number;
  impacts: Impact[];
  unchanged: number[];
  memories: string[];
}
export interface Explanation {
  decision: Decision;
  replayed: Answer;
  withdrawal: Invalidation | null;
  receipt: Receipt | null;
}
export interface Delta {
  decisions: Decision[];
  withdrawals: Invalidation[];
  receipts: Receipt[];
  events: Notice[];
  invalidated: string[];
  remembered: Memory[];
}
export type ErrorCode =
  | "INVALID"
  | "LIMIT"
  | "MISSING"
  | "CONFLICT"
  | "DENIED"
  | "CLOCK"
  | "CORRUPT"
  | "CURSOR"
  | "EXPIRED";
export class DecisionError extends Error {
  constructor(public readonly code: ErrorCode) {
    super(code);
    this.name = "DecisionError";
  }
}
export function check(condition: unknown, code: ErrorCode = "INVALID"): asserts condition {
  if (!condition) throw new DecisionError(code);
}
export const limits = Object.freeze({
  pools: 64,
  holds: 64,
  goals: 64,
  pending: 32,
  memories: 512,
  changes: 128,
  page: 200,
});
export function integer(n: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): asserts n is number {
  check(typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max);
}
export function label(v: unknown): asserts v is string {
  check(typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(v));
}
export function object(v: unknown, fields: string[]) {
  check(
    v != null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      Object.keys(v).length === fields.length &&
      fields.every((f) => Object.hasOwn(v, f)),
  );
}
export function stamp(t: number) {
  integer(t, 0, 8640000000000000);
  return t;
}
export function code(s: string) {
  check(typeof s === "string" && /^[A-Z][A-Z0-9_-]{0,23}$/.test(s));
}
export function offer(o: Offer) {
  object(o, ["id", "region", "gb", "cents"]);
  code(o.id);
  code(o.region);
  integer(o.gb, 0, 1000000000);
  integer(o.cents, 0, 1000000000);
}
export function request(r: Goal) {
  object(r, ["id", "region", "gb", "ceilingCents"]);
  integer(r.id);
  code(r.region);
  integer(r.gb, 1, 1000000000);
  integer(r.ceilingCents, 0, 1000000000);
}
export function hold(h: Hold) {
  object(h, ["pool", "id", "from", "until"]);
  code(h.pool);
  integer(h.id);
  stamp(h.from);
  if (h.until !== null) check(stamp(h.until) > h.from);
}
export function change(v: Change) {
  check(v && typeof v === "object");
  switch (v.kind) {
    case "offer":
      object(v, ["kind", "offer"]);
      offer(v.offer);
      break;
    case "hold": {
      const { kind: _, ...rest } = v;
      hold(rest);
      break;
    }
    case "release":
      object(v, ["kind", "pool", "id"]);
      code(v.pool);
      integer(v.id);
      break;
    case "coverage":
      object(v, ["kind", "complete", "validUntil"]);
      check(typeof v.complete === "boolean");
      stamp(v.validUntil);
      break;
    case "grant":
      object(v, ["kind", "enabled"]);
      check(typeof v.enabled === "boolean");
      break;
    case "request":
      object(v, ["kind", "goal"]);
      request(v.goal);
      break;
    default:
      throw new DecisionError("INVALID");
  }
}
const kind = (id: string, parents: string[] = []) => ({
  id,
  parents,
  refs: {},
  views: {},
  fields: { revision: { type: "integer" } },
});
const schema = domain({
  format: "fjell.domain/1",
  name: "Decisions",
  version: 1,
  items: {
    reservation: kind("integer"),
    decision: kind("integer", ["reservation"]),
    pool: kind("string"),
    hold: kind("integer", ["pool"]),
  },
});
export function reference(scope: string, id: number, pk: number): DecisionRef {
  label(scope);
  integer(id);
  integer(pk, 1);
  return {
    scope,
    key: key(schema, { kt: "decision", pk, loc: [{ kt: "reservation", lk: id }] }) as DecisionKey,
  };
}
export function validateRef(scope: string, ref: DecisionRef) {
  object(ref, ["scope", "key"]);
  check(scope === ref.scope, "DENIED");
  try {
    key(schema, ref.key);
  } catch {
    throw new DecisionError("INVALID");
  }
  check(ref.key.kt === "decision");
  integer(ref.key.pk, 1);
  integer(ref.key.loc[0].lk);
}
export function sameRef(a: DecisionRef, b: DecisionRef) {
  return a.scope === b.scope && identity(a.key) === identity(b.key);
}
export function fresh(): Delta {
  return {
    decisions: [],
    withdrawals: [],
    receipts: [],
    events: [],
    invalidated: [],
    remembered: [],
  };
}
export function blank(id: number): Booking {
  return { id, revision: 1, at: null, pool: null, gb: 0, cents: 0, decision: null };
}
export function active(s: State, id: number) {
  integer(id);
  const row = s.goals.find((x) => x.goal.id === id);
  check(row, "MISSING");
  return row;
}
