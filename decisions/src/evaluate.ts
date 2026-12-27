import type {
  State,
  Goal,
  Booking,
  Answer,
  Candidate,
  Reason,
  Evidence,
  ActiveGoal,
  Offer,
  Hold,
  Decision,
  Policy,
  Receipt,
} from "./model.js";
import { check, request, validateRef } from "./model.js";

export const compare = (a: Offer, b: Offer) =>
  a.cents - b.cents || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
export const held = (h: Hold, at: number) => h.from <= at && (h.until === null || at < h.until);
export function deadline(policy: Policy, holds: Hold[], at: number) {
  let next = policy.complete && policy.validUntil > at ? policy.validUntil : Infinity;
  for (const h of holds) {
    if (h.from > at) next = Math.min(next, h.from);
    if (h.until !== null && h.until > at) next = Math.min(next, h.until);
  }
  return Number.isFinite(next) ? next : null;
}
function classify(
  s: Pick<Candidate, "region" | "available" | "cents" | "blocks">,
  g: Goal,
  p: Policy,
  at: number,
): Candidate["verdict"] {
  if (s.region !== g.region) return "region";
  if (s.available < g.gb) return "capacity";
  if (s.cents > g.ceilingCents) return "price";
  if (!p.complete || p.validUntil <= at) return "unknown";
  return s.blocks.length ? "hold" : "eligible";
}
export function capture(
  state: State,
  goal: Goal,
  booking: Booking,
  at: number,
  observedAt = at,
): Evidence {
  const occupancy = new Map<string, number>();
  for (const { booking: b } of state.goals)
    if (b.pool !== null && b.id !== goal.id)
      occupancy.set(b.pool, (occupancy.get(b.pool) ?? 0) + b.gb);
  const blocked = new Map<string, number[]>();
  for (const h of state.holds)
    if (held(h, at)) {
      if (!blocked.has(h.pool)) blocked.set(h.pool, []);
      blocked.get(h.pool)!.push(h.id);
    }
  const candidates = state.offers
    .map((o) => {
      const data = {
        ...o,
        available: o.gb - (occupancy.get(o.id) ?? 0),
        blocks: blocked.get(o.id) ?? [],
      };
      return { ...data, verdict: classify(data, goal, state.policy, at) };
    })
    .sort(compare);
  return {
    effectiveAt: at,
    observedAt,
    policy: { ...state.policy },
    goal: { ...goal },
    booking: { ...booking },
    candidates,
    holds: state.holds.map((h) => ({ ...h })),
    nextBoundary: deadline(state.policy, state.holds, at),
    order: ["cents", "id"],
    rules: "reserve-storage/1",
  };
}
export function evaluate(e: Evidence): Answer {
  if (!e.policy.enabled) return { outcome: "revoked", pool: null, cents: null };
  if (!e.policy.complete || e.policy.validUntil <= e.effectiveAt)
    return { outcome: "unknown", pool: null, cents: null };
  const winner = e.candidates.find((c) => c.verdict === "eligible");
  return winner
    ? { outcome: "selected", pool: winner.id, cents: winner.cents }
    : { outcome: "unavailable", pool: null, cents: null };
}
/** Reclassify the stored offers at the original business time. Never ask today's catalogue. */
export function replay(d: Decision) {
  const e = d.evidence;
  check(e.rules === "reserve-storage/1", "CORRUPT");
  const candidates = e.candidates
    .map((c) => {
      const data = {
        ...c,
        blocks: e.holds.filter((h) => h.pool === c.id && held(h, e.effectiveAt)).map((h) => h.id),
      };
      return { ...data, verdict: classify(data, e.goal, e.policy, e.effectiveAt) };
    })
    .sort(compare);
  const answer = evaluate({ ...e, candidates });
  check(
    answer.outcome === d.answer.outcome &&
      answer.pool === d.answer.pool &&
      answer.cents === d.answer.cents,
    "CORRUPT",
  );
  return answer;
}
export function settled(booking: Booking, goal: Goal, answer: Answer) {
  return (
    answer.pool !== null &&
    booking.pool === answer.pool &&
    booking.gb === goal.gb &&
    booking.cents === answer.cents
  );
}
export function terms(a: Goal, b: Goal) {
  return (
    a.id === b.id && a.region === b.region && a.gb === b.gb && a.ceilingCents === b.ceilingCents
  );
}
export function changed(before: Decision, e: Evidence, answer: Answer): Reason | null {
  const prior = before.evidence,
    w = before.answer;
  if (prior.policy.epoch !== e.policy.epoch || prior.policy.enabled !== e.policy.enabled)
    return "grant";
  if (!terms(prior.goal, e.goal)) return "request";
  if (w.outcome !== answer.outcome && (w.outcome === "unknown" || answer.outcome === "unknown"))
    return answer.outcome === "unknown" && e.policy.complete ? "expiry" : "coverage";
  if (w.pool !== null) {
    const candidate = e.candidates.find((o) => o.id === w.pool);
    if (!candidate) return "capacity";
    if (candidate.verdict !== "eligible")
      return candidate.verdict === "unknown" ? "coverage" : candidate.verdict;
    if (candidate.cents !== w.cents) return "price";
    if (answer.pool !== w.pool) return "outbid";
    // The selected pool had no matching holds then. An interval first
    // reported after it ended can invalidate the historical observation.
    if (e.holds.some((h) => h.pool === w.pool && held(h, prior.effectiveAt))) return "correction";
  }
  if (w.outcome !== answer.outcome) return "available";
  // Approval of this exact proposal keeps its decision as the active explanation.
  if (e.booking.revision !== prior.booking.revision && e.booking.decision !== before.ref.key.pk)
    return "target";
  return null;
}
export function concern(active: ActiveGoal, e: Evidence, answer: Answer): Reason | null {
  const b = active.booking;
  if (!b.pool) return null;
  if (!e.policy.enabled) return "grant";
  if (!e.policy.complete) return "coverage";
  if (e.policy.validUntil <= e.effectiveAt) return "expiry";
  if (b.gb !== e.goal.gb) return "request";
  const row = e.candidates.find((c) => c.id === b.pool);
  if (!row) return "capacity";
  if (row.verdict !== "eligible") return row.verdict === "unknown" ? "coverage" : row.verdict;
  if (row.cents !== b.cents) return "price";
  if (b.at !== null && e.holds.some((h) => h.pool === b.pool && held(h, b.at!)))
    return "correction";
  return b.pool !== answer.pool ? "outbid" : null;
}
export interface Quote {
  answer: Answer;
  fallback: Answer;
  minimumCents: number | null;
  resilientCents: number | null;
  extraCents: number | null;
  sufficesAfterOneLoss: boolean | null;
}
/** All options use one reservation at a time. Never spend or modify the ceiling. */
export function quote(state: State, goal: Goal, at: number): Quote {
  request(goal);
  const e = capture(
    state,
    goal,
    { id: goal.id, revision: 0, at: null, pool: null, cents: 0, gb: 0, decision: null },
    at,
  );
  const answer = evaluate(e);
  const fallback = evaluate({ ...e, candidates: e.candidates.filter((c) => c.id !== answer.pool) });
  const allowed = answer.outcome !== "unknown" && answer.outcome !== "revoked";
  const enough = allowed
    ? e.candidates.filter(
        (c) => c.region === goal.region && c.available >= goal.gb && !c.blocks.length,
      )
    : [];
  const second = enough[1]?.cents ?? null;
  return {
    answer,
    fallback,
    minimumCents: enough[0]?.cents ?? null,
    resilientCents: second,
    extraCents: second === null ? null : Math.max(0, second - goal.ceilingCents),
    sufficesAfterOneLoss: allowed ? fallback.pool !== null : null,
  };
}

/** Ask what the same approval would have selected with updated hold windows.
 * Keep the original price, capacity, policy and rank order. This is advisory.
 * The caller must obtain both inputs from its authorized host. */
export function reassessReceipt(receipt: Receipt, snapshot: State) {
  validateRef(snapshot.scope, receipt.ref);
  check(snapshot.asOf >= receipt.at, "CLOCK");
  const e = receipt.accepted;
  check(
    e.rules === "reserve-storage/1" &&
      e.effectiveAt === receipt.at &&
      e.goal.id === receipt.ref.key.loc[0].lk &&
      receipt.after.decision === receipt.ref.key.pk,
    "CORRUPT",
  );
  const recorded = evaluate(e);
  check(recorded.pool !== null && settled(receipt.after, e.goal, recorded), "CORRUPT");
  const candidates = e.candidates
    .map((c) => {
      const data = {
        ...c,
        blocks: snapshot.holds
          .filter((h) => h.pool === c.id && held(h, receipt.at))
          .map((h) => h.id),
      };
      return { ...data, verdict: classify(data, e.goal, e.policy, receipt.at) };
    })
    .sort(compare);
  const corrected = evaluate({ ...e, candidates });
  return {
    recorded,
    corrected,
    approvedAt: receipt.at,
    knownAt: snapshot.asOf,
    needsReview: !settled(receipt.after, e.goal, corrected),
  };
}
