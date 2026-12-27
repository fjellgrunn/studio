import { check, code, integer } from "./model.js";
export interface Source {
  id: string;
  cost: number;
  cents: number;
}
export type Objective = "cheapest" | "resilient";
export interface Choice {
  next: string | null;
  resolved: number;
  costSum: number;
}
export interface Witness {
  focus: string;
  assumptions: Record<string, boolean>;
  open: string;
  closed: string;
}
export interface Plan extends Choice {
  cases: number;
  answer: string | null;
  options: Choice[];
  extra: number | null;
  witness: Witness | null;
}
const bit = (i: number) => 1 << i;
const positive = (x: number, i: number) => Boolean(x & bit(i));
function prefer(a: Choice, b: Choice) {
  return a.resolved > b.resolved || (a.resolved === b.resolved && a.costSum < b.costSum);
}
/**
 * Search all and only the unknown, affordable questions. Each compatible
 * completion counts once. Maximize conclusive cases, then minimize total query
 * cost across all branches, then prefer lower price and pool ID. A null value
 * denotes an unavailable source. Absence denotes an unasked source.
 */
export function plan(
  catalogue: readonly Source[],
  objective: Objective,
  credits: number,
  evidence: Readonly<Record<string, boolean | null>> = {},
): Plan {
  check(objective === "cheapest" || objective === "resilient");
  integer(credits, 0, 4096);
  check(Array.isArray(catalogue) && catalogue.length <= 8, "LIMIT");
  check(evidence !== null && typeof evidence === "object" && !Array.isArray(evidence));
  for (const x of catalogue) {
    code(x.id);
    integer(x.cost, 1, 128);
    integer(x.cents, 0, 1000000000);
  }
  const sources = [...catalogue].sort(
    (a, b) => a.cents - b.cents || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const names = new Set(sources.map((o) => o.id));
  check(names.size === sources.length);
  for (const [k, v] of Object.entries(evidence))
    check(names.has(k) && (v === null || typeof v === "boolean"));
  const possible = Array.from({ length: bit(sources.length) }, (_, i) => i).filter((x) =>
    sources.every(({ id }, i) => evidence[id] == null || evidence[id] === positive(x, i)),
  );
  function outcome(bits: number) {
    if (objective === "resilient") return (bits & (bits - 1)) !== 0 ? "yes" : "no";
    return sources.find((_, i) => positive(bits, i))?.id ?? "none";
  }
  type Solution = Choice & { answer: string | null; options: Choice[] };
  function solve(budget: number) {
    const memo = new Map<number, Solution>();
    // Each subproblem has one remaining budget, determined by the set of
    // answered questions. Two masks identify its partial assignment.
    function best(cases: number[], asked: number, yes: number, remaining: number): Solution {
      const key = asked * 256 + yes;
      const cached = memo.get(key);
      if (cached) return cached;
      const value = outcome(cases[0]!);
      const certain = cases.every((x) => outcome(x) === value);
      let chosen: Choice = { next: null, resolved: certain ? cases.length : 0, costSum: 0 };
      const options: Choice[] = [];
      if (!certain)
        for (const [i, { id, cost }] of sources.entries()) {
          if (positive(asked, i) || Object.hasOwn(evidence, id) || cost > remaining) continue;
          const a = best(
            cases.filter((b) => !positive(b, i)),
            asked | bit(i),
            yes,
            remaining - cost,
          );
          const b = best(
            cases.filter((b) => positive(b, i)),
            asked | bit(i),
            yes | bit(i),
            remaining - cost,
          );
          const option = {
            next: id,
            resolved: a.resolved + b.resolved,
            costSum: cases.length * cost + a.costSum + b.costSum,
          };
          options.push(option);
          if (prefer(option, chosen)) chosen = option;
        }
      const result = { ...chosen, answer: certain ? value : null, options };
      memo.set(key, result);
      return result;
    }
    return best(possible, 0, 0, budget);
  }
  const solved = solve(credits);
  let extra: number | null = 0,
    focus = solved.next;
  if (!focus && !solved.answer) {
    let low = credits,
      high = sources.reduce((n, r) => n + (Object.hasOwn(evidence, r.id) ? 0 : r.cost), 0);
    if (high <= credits || !solve(high).next) extra = null;
    else {
      while (low + 1 < high) {
        const mid = Math.floor((low + high) / 2);
        if (solve(mid).next) high = mid;
        else low = mid;
      }
      extra = high - credits;
      focus = solve(high).next;
    }
  }
  let witness: Witness | null = null;
  if (!solved.answer) {
    // Even if every distinguishing question is blocked, show a pair of
    // compatible outcomes differing in just one unknown owner's assertion.
    for (const [i, { id }] of sources.entries()) {
      if ((focus && id !== focus) || evidence[id] != null) continue;
      const b = possible.find((x) => !positive(x, i) && outcome(x) !== outcome(x | bit(i)));
      if (b === undefined) continue;
      const assumptions = Object.fromEntries(
        sources.flatMap((o, j) =>
          i === j || evidence[o.id] != null ? [] : [[o.id, positive(b, j)]],
        ),
      );
      witness = { focus: id, assumptions, closed: outcome(b), open: outcome(b | bit(i)) };
      break;
    }
    check(witness, "CORRUPT");
  }
  return { ...solved, cases: possible.length, extra, witness };
}
