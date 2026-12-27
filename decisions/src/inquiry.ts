import { check, code, integer, label, object, offer, stamp } from "./model.js";
import type { Offer } from "./model.js";
import { compare } from "./evaluate.js";
import { plan, type Plan, type Objective } from "./planner.js";

export interface Owner extends Offer {
  owner: string;
  cost: number;
}
export interface InquirySpec {
  id: string;
  objective: Objective;
  region: string;
  gb: number;
  ceilingCents: number;
  credits: number;
  catalogue: Owner[];
}
export interface Question {
  operation: "pool-open/1";
  scope: string;
  inquiry: string;
  round: number;
  owner: string;
  pool: string;
  region: string;
  gb: number;
  ceilingCents: number;
  issuedAt: number;
  cost: number;
}
export interface Claim {
  open: boolean | null;
  from: number;
  until: number;
  revision: number;
}
export type Instruction =
  | { kind: "tick" }
  | { kind: "ask" }
  | { kind: "fund"; amount: number }
  | { kind: "reply" | "correct"; ticket: Question; claim: Claim };
export interface Report {
  ticket: Question;
  claim: Claim;
  observedAt: number;
}
export interface Inquiry {
  scope: string;
  spec: InquirySpec;
  epoch: number;
  revision: number;
  at: number;
  limit: number;
  spent: number;
  round: number;
  pending: Question | null;
  reports: Report[];
  plan: Plan;
  nextBoundary: number | null;
  revoked: boolean;
}
export interface InquiryHost {
  inquiry(id: string): Inquiry | Promise<Inquiry>;
  submit(id: string, revision: number, command: Instruction): Inquiry | Promise<Inquiry>;
}
export function beginInquiry(scope: string, spec: InquirySpec, now: number, epoch = 1): Inquiry {
  stamp(now);
  label(scope);
  integer(epoch, 1);
  object(spec, ["id", "objective", "region", "gb", "ceilingCents", "credits", "catalogue"]);
  label(spec.id);
  code(spec.region);
  integer(spec.gb, 1, 1000000000);
  integer(spec.ceilingCents, 0, 1000000000);
  integer(spec.credits, 0, 4096);
  check(Array.isArray(spec.catalogue) && spec.catalogue.length <= 8, "LIMIT");
  for (const o of spec.catalogue) {
    const { owner, cost, ...data } = o;
    offer(data);
    label(owner);
    integer(cost, 1, 128);
  }
  check(new Set(spec.catalogue.map((c) => c.id)).size === spec.catalogue.length);
  const narrowed = structuredClone(spec);
  narrowed.catalogue = narrowed.catalogue
    .filter((o) => o.region === spec.region && o.gb >= spec.gb && o.cents <= spec.ceilingCents)
    .sort(compare);
  const p = plan(narrowed.catalogue, narrowed.objective, spec.credits);
  return {
    scope,
    spec: narrowed,
    epoch,
    revision: 1,
    at: now,
    limit: spec.credits,
    spent: 0,
    round: 0,
    pending: null,
    reports: [],
    plan: p,
    nextBoundary: null,
    revoked: false,
  };
}
/** Use a stored earlier revision to inspect knowledge before this one. */
export function knownAt(s: Inquiry, now: number) {
  stamp(now);
  check(now >= s.at, "CLOCK");
  const facts: Record<string, boolean | null> = {};
  for (const { ticket, claim } of s.reports)
    if (claim.from <= now && now < claim.until) facts[ticket.pool] = claim.open;
  return facts;
}
function refresh(s: Inquiry, now: number) {
  const facts = knownAt(s, now);
  s.plan = plan(s.spec.catalogue, s.spec.objective, s.limit - s.spent, facts);
  // A correction may resolve the original goal or settle the outstanding
  // question before its delayed reply arrives. Never send it a second time.
  if (s.pending && (s.plan.answer !== null || Object.hasOwn(facts, s.pending.pool)))
    s.pending = null;
  const until = Math.min(...s.reports.filter((r) => r.claim.until > now).map((r) => r.claim.until));
  s.nextBoundary = Number.isFinite(until) ? until : null;
}
function ticketEqual(a: Question, b: Question) {
  const keys = Object.keys(b) as (keyof Question)[];
  object(a, keys);
  return keys.every((k) => a[k] === b[k]);
}
export function advanceInquiry(
  current: Inquiry,
  command: Instruction,
  now: number,
  epoch = current.epoch,
): Inquiry {
  stamp(now);
  check(now >= current.at, "CLOCK");
  const s = structuredClone(current);
  let touched = false;
  if (s.revoked || s.epoch !== epoch) {
    check(command.kind === "tick", "DENIED");
    if (!s.revoked) {
      s.revoked = true;
      s.nextBoundary = null;
      s.pending = null;
      s.at = now;
      s.revision++;
      s.plan = {
        next: null,
        answer: null,
        options: [],
        witness: null,
        cases: 0,
        resolved: 0,
        extra: null,
        costSum: 0,
      };
    }
    return s;
  }
  if (s.nextBoundary !== null && s.nextBoundary <= now) {
    refresh(s, now);
    touched = true;
  }
  switch (command.kind) {
    case "tick":
      object(command, ["kind"]);
      break;
    case "fund":
      object(command, ["kind", "amount"]);
      integer(command.amount, 1, 4096 - s.limit);
      s.limit += command.amount;
      touched = true;
      break;
    case "ask": {
      object(command, ["kind"]);
      if (s.pending) break;
      const owner = s.spec.catalogue.find((o) => o.id === s.plan.next);
      check(owner && owner.cost <= s.limit - s.spent, "LIMIT");
      s.pending = {
        operation: "pool-open/1",
        scope: s.scope,
        inquiry: s.spec.id,
        round: ++s.round,
        owner: owner.owner,
        pool: owner.id,
        region: s.spec.region,
        gb: s.spec.gb,
        ceilingCents: s.spec.ceilingCents,
        issuedAt: now,
        cost: owner.cost,
      };
      s.spent += owner.cost;
      touched = true;
      break;
    }
    case "reply":
    case "correct": {
      object(command, ["kind", "claim", "ticket"]);
      const { claim, ticket } = command;
      object(claim, ["open", "from", "until", "revision"]);
      check(claim.open === null || typeof claim.open === "boolean");
      integer(claim.revision, 1);
      check(stamp(claim.from) <= now && now < stamp(claim.until), "EXPIRED");
      check(ticket && typeof ticket === "object");
      const known = s.reports.find((r) => r.ticket.pool === ticket.pool);
      if (command.kind === "reply") {
        check(s.pending && ticketEqual(ticket, s.pending), "CONFLICT");
        s.pending = null;
      } else {
        check(known && ticketEqual(ticket, known.ticket), "CONFLICT");
      }
      if (known) check(claim.revision > known.claim.revision, "CONFLICT");
      s.reports = s.reports.filter((r) => r.ticket.pool !== ticket.pool);
      s.reports.push({ ticket: structuredClone(ticket), claim: { ...claim }, observedAt: now });
      touched = true;
      break;
    }
    default:
      check(false);
  }
  if (touched) {
    s.at = now;
    s.revision++;
    refresh(s, now);
  }
  return s;
}
/**
 * A caller-controlled investigation. Debit and persist before contacting the
 * selected owner. Retrying passes the same outstanding ticket to the owner.
 * The host authenticates replies and maps the fixed owner to a trusted client.
 */
export async function investigate(
  host: InquiryHost,
  id: string,
  ask: (question: Question) => Promise<Claim>,
  maxQuestions = 8,
) {
  integer(maxQuestions, 1, 8);
  let current = await host.inquiry(id);
  for (let i = 0; i < maxQuestions; i++) {
    if (current.revoked || (!current.pending && !current.plan.next)) break;
    // Even a paid, outstanding ticket needs live authority before redelivery.
    current = await host.submit(id, current.revision, { kind: "ask" });
    const ticket = current.pending;
    check(ticket, "CONFLICT");
    const claim = await ask(structuredClone(ticket));
    current = await host.submit(id, current.revision, { kind: "reply", ticket, claim });
  }
  return current;
}
