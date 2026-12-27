import type { Answer, Change, Goal, Impact, Reason, State } from "./model.js";
import { check, code, integer, limits, object, request, stamp } from "./model.js";
import { preview } from "./api.js";

export const reasons: Record<Reason, string> = {
  correction: "A late hold covers the original decision or approval",
  start: "New request",
  grant: "Approval rights changed",
  coverage: "Policy coverage changed",
  expiry: "Evidence expired",
  request: "Request terms changed",
  capacity: "Available capacity changed",
  price: "The price changed",
  hold: "A matching hold blocks this pool",
  region: "The region changed",
  outbid: "A cheaper eligible pool is available",
  available: "Eligibility changed",
  target: "The reservation changed",
};
export const actions: Record<Impact["action"] | "unchanged", string> = {
  open: "New request",
  replace: "Replace",
  stop: "Withdraw",
  review: "Review",
  clear: "Clear review",
  satisfied: "Satisfied",
  unchanged: "Unchanged",
};
export interface Comparison {
  goal: Goal;
  decision: number | null;
  before: Answer | null;
  after: Answer;
  action: keyof typeof actions;
  reason: Reason | null;
  booking: { pool: string | null; cents: number; revision: number };
}
export interface Inspection {
  format: "fjell.decisions.inspection/1";
  version: number;
  at: number;
  changes: number;
  affectedMemories: number;
  rows: Comparison[];
}
/** A read-only comparison derived from a single authorized snapshot.
 * No scope, owner IDs, raw policy rows, memory text or action handles. */
export function inspect(state: State, changes: Change[]): Inspection {
  const diff = preview(state, state.asOf, changes);
  const current = new Map(state.goals.map((r) => [r.goal.id, r]));
  const goals = new Map(state.goals.map((r) => [r.goal.id, r.goal]));
  for (const c of changes) if (c.kind === "request") goals.set(c.goal.id, c.goal);
  const effects = new Map(diff.impacts.map((i) => [i.id, i]));
  const rows = Array.from(goals.values())
    .sort((a, b) => a.id - b.id)
    .map((goal): Comparison => {
      const row = current.get(goal.id),
        effect = effects.get(goal.id);
      const b = row?.booking;
      const after = effect?.after ?? row?.head.answer;
      check(after, "CORRUPT");
      return {
        goal,
        decision: row?.head.ref.key.pk ?? null,
        before: row?.head.answer ?? null,
        after,
        action: effect?.action ?? "unchanged",
        reason: effect?.reason ?? null,
        booking: { pool: b?.pool ?? null, cents: b?.cents ?? 0, revision: b?.revision ?? 1 },
      };
    });
  return structuredClone({
    format: "fjell.decisions.inspection/1",
    version: diff.version,
    at: diff.at,
    changes: changes.length,
    affectedMemories: diff.memories.length,
    rows,
  });
}
function validAnswer(a: Answer) {
  object(a, ["outcome", "pool", "cents"]);
  if (a.outcome === "selected") {
    code(a.pool);
    integer(a.cents, 0, 1000000000);
  } else
    check(
      ["unknown", "revoked", "unavailable"].includes(a.outcome) &&
        a.pool === null &&
        a.cents === null,
    );
}
/** A file never conveys authority. Only accept a small display-only shape. */
export function parseInspection(source: string): Inspection {
  check(typeof source === "string" && source.length <= 262144, "LIMIT");
  let r: Inspection;
  try {
    r = JSON.parse(source);
  } catch {
    check(false);
  }
  object(r, ["format", "version", "at", "changes", "affectedMemories", "rows"]);
  check(r.format === "fjell.decisions.inspection/1");
  integer(r.version, 1);
  stamp(r.at);
  integer(r.changes, 1, limits.changes);
  integer(r.affectedMemories, 0, limits.memories);
  check(Array.isArray(r.rows) && r.rows.length <= limits.goals, "LIMIT");
  for (const x of r.rows) {
    object(x, ["goal", "decision", "before", "after", "action", "reason", "booking"]);
    request(x.goal);
    object(x.booking, ["pool", "cents", "revision"]);
    if (x.booking.pool !== null) code(x.booking.pool);
    integer(x.booking.cents, 0, 1000000000);
    integer(x.booking.revision, 1);
    if (x.decision !== null) integer(x.decision, 1);
    if (x.before !== null) validAnswer(x.before);
    validAnswer(x.after);
    check((x.decision === null) === (x.before === null));
    check((x.decision === null) === (x.action === "open"));
    if (x.booking.pool === null) check(x.booking.cents === 0 && x.booking.revision === 1);
    else check(x.booking.revision > 1);
    if (x.action === "unchanged")
      check(
        x.before &&
          x.before.outcome === x.after.outcome &&
          x.before.pool === x.after.pool &&
          x.before.cents === x.after.cents,
      );
    if (x.action === "stop") check(!x.after.pool);
    if (x.action === "review" || x.action === "clear") check(x.booking.pool !== null);
    check(typeof x.action === "string" && Object.hasOwn(actions, x.action));
    check(x.reason === null || (typeof x.reason === "string" && Object.hasOwn(reasons, x.reason)));
    check((x.action === "unchanged") === (x.reason === null));
  }
  check(new Set(r.rows.map((x) => x.goal.id)).size === r.rows.length);
  const ids = r.rows.flatMap((x) => (x.decision === null ? [] : [x.decision]));
  check(new Set(ids).size === ids.length);
  return r;
}
