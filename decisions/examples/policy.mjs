// Independent evaluator for both objectives. Array positions in this file
// are independent of the bit assignments in the policy implementation.
import { plan as choose } from "@fjell/decisions";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const costs = { FRA: 1, DUB: 1, HEL: 1, AMS: 3 };
const names = Object.keys(costs);
const order = ["AMS", "HEL", "FRA", "DUB"];
const catalogue = order.map((id, i) => ({ id, cost: costs[id], cents: [600, 700, 900, 1200][i] }));
const plan = (goal, budget, known) => choose(catalogue, goal, budget, known);
const assignments = names.reduce(
  (v, name) => v.flatMap((row) => [row, { ...row, [name]: true }, { ...row, [name]: false }]),
  [{}],
);
const all = assignments.filter((x) => Object.keys(x).length === 4);
const fits = (known) => all.filter((t) => Object.entries(known).every(([k, v]) => t[k] === v));
function correct(goal, t) {
  if (goal === "cheapest") return order.find((k) => t[k]) || "none";
  return Object.values(t).filter(Boolean).length >= 2 ? "yes" : "no";
}
const compare = (a, b) =>
  b.wins - a.wins || a.spent - b.spent || order.indexOf(a.next) - order.indexOf(b.next);
// Search directly over assignments with optional early stopping. Count cost
// on every path, including paths that do not yield a conclusive answer.
function oracle(goal, known, budget) {
  const cases = fits(known);
  const valid = new Set(cases.map((c) => correct(goal, c)));
  if (valid.size === 1)
    return { wins: cases.length, spent: 0, next: null, answer: valid.values().next().value };
  const choices = [{ wins: 0, spent: 0, next: null, answer: null }];
  for (const k of names) {
    if (k in known || costs[k] > budget) continue;
    const success = oracle(goal, { ...known, [k]: true }, budget - costs[k]);
    const failure = oracle(goal, { ...known, [k]: false }, budget - costs[k]);
    choices.push({
      wins: success.wins + failure.wins,
      spent: costs[k] * cases.length + success.spent + failure.spent,
      next: k,
      answer: null,
    });
  }
  return choices.sort(compare)[0];
}
export function verify() {
  const result = {
    scope:
      "Two goals, four Boolean owner replies, every partial observation and every query budget from zero to seven. Each consistent completion is counted once per starting state.",
    states: 0,
    completions: 0,
    correctAnswers: 0,
    abstentions: 0,
    witnesses: 0,
    initial: {},
  };
  for (const goal of ["cheapest", "resilient"]) {
    const initial = plan(goal, 3);
    result.initial[goal] = { first: initial.next, conclusive: initial.resolved, of: initial.cases };
    for (const known of assignments)
      for (let budget = 0; budget <= 7; budget++) {
        const p = plan(goal, budget, known);
        result.states++;
        const expected = oracle(goal, known, budget);
        assert.deepEqual(
          { wins: p.resolved, spent: p.costSum, next: p.next, answer: p.answer },
          expected,
        );
        const worlds = fits(known);
        assert.equal(worlds.length, p.cases);
        if (!p.answer) {
          const w = p.witness;
          assert(!(w.focus in known));
          const base = { ...known, ...w.assumptions };
          assert.equal(fits(base).length, 2);
          assert.deepEqual({ ...base, ...known }, base);
          assert.notEqual(w.open, w.closed);
          for (const open of [true, false]) {
            const truth = { ...base, [w.focus]: open };
            assert.equal(fits(truth).length, 1);
            assert.equal(correct(goal, truth), open ? w.open : w.closed);
          }
          result.witnesses++;
          if (!p.next) {
            assert(p.extra > 0);
            for (let i = 1; i < p.extra; i++) assert.equal(oracle(goal, known, budget + i).wins, 0);
            assert(oracle(goal, known, budget + p.extra).wins > 0);
          }
        }
        let spent = 0,
          won = 0;
        for (const t of worlds) {
          result.completions++;
          const claims = { ...known };
          let remaining = budget,
            s = p;
          while (s.next) {
            const k = s.next;
            assert(!(k in claims));
            assert(costs[k] <= remaining);
            remaining -= costs[k];
            claims[k] = t[k];
            s = plan(goal, remaining, claims);
          }
          spent += budget - remaining;
          if (s.answer !== null) {
            assert.equal(s.answer, correct(goal, t));
            assert(fits(claims).every((ex) => correct(goal, ex) === s.answer));
            result.correctAnswers++;
            won++;
          } else {
            assert.equal(oracle(goal, claims, remaining).wins, 0);
            result.abstentions++;
          }
        }
        assert.equal(spent, p.costSum);
        assert.equal(won, p.resolved);
      }
  }
  assert.equal(result.states, 1296);
  assert.equal(result.completions, 4096);
  return result;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(verify(), null, 2));
