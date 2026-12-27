import type {
  Change,
  Decision,
  DecisionRef,
  Explanation,
  Goal,
  Memory,
  Notice,
  Page,
  Preview,
  State,
} from "./model.js";
import { active, check, integer, limits, code, label, validateRef } from "./model.js";
import { Frame } from "./frame.js";
import { quote, capture, type Quote } from "./evaluate.js";

export function preview(state: State, at: number, changes: Change[]): Preview {
  const trial = new Frame(state, at);
  trial.advance();
  return trial.apply(changes, trial.state.version);
}
export function without(state: State, goalId: number, pool: string, at: number): Quote {
  code(pool);
  const goal = active(state, goalId).goal;
  check(
    state.offers.some((o) => o.id === pool && o.region === goal.region),
    "MISSING",
  );
  return quote({ ...state, offers: state.offers.filter((o) => o.id !== pool) }, goal, at);
}
export function page(
  after: number,
  limit: number,
  cursor: number,
  events: Notice[],
  wakeInMs?: number,
): Page {
  integer(after);
  integer(limit, 1, limits.page);
  check(after <= cursor, "CURSOR");
  const rows = events.slice(0, limit);
  check(
    rows.length === Math.min(limit, cursor - after) &&
      rows.every((e, i) => e.cursor === after + i + 1),
    "CURSOR",
  );
  const next = rows.at(-1)?.cursor ?? after;
  const result: Page = { after, events: rows, cursor: next, more: next < cursor };
  if (wakeInMs !== undefined) {
    integer(wakeInMs);
    result.wakeInMs = wakeInMs;
  }
  return result;
}
export interface WatchOptions {
  after: number;
  signal: AbortSignal;
  intervalMs?: number;
  limit?: number;
}
type Maybe<T> = T | Promise<T>;
/** Only explicit reads. The host never hands the observer its database, secret or writer. */
export interface Reader {
  current(id: number): Maybe<Decision>;
  explain(ref: DecisionRef): Maybe<Explanation>;
  without(id: number, pool: string): Maybe<Quote>;
  quote(goal: Goal): Maybe<Quote>;
  poll(after: number, limit?: number, schedule?: boolean): Maybe<Page>;
  recall(id: string): Maybe<Memory | null>;
}
export interface Inspector extends Reader {
  read(): Maybe<State>;
  preview(changes: Change[]): Maybe<Preview>;
}
export function reader(host: Reader): Reader {
  return Object.freeze({
    current: (id: number) => host.current(id),
    explain: (ref: DecisionRef) => host.explain(ref),
    without: (id: number, pool: string) => host.without(id, pool),
    quote: (goal: Goal) => host.quote(goal),
    poll: (after: number, limit?: number, schedule?: boolean) => host.poll(after, limit, schedule),
    recall: (id: string) => host.recall(id),
  });
}
function wait(signal: AbortSignal, interval: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, interval);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}
/** Consume on demand. Save each cursor after the corresponding effect is durable. */
export async function* watch(
  source: Pick<Reader, "poll">,
  options: WatchOptions,
): AsyncGenerator<Notice> {
  const { signal, intervalMs = 500, limit = 50 } = options;
  integer(intervalMs, 10, 60000);
  integer(limit, 1, limits.page);
  let cursor = options.after;
  integer(cursor);
  while (!signal.aborted) {
    const started = performance.now();
    const result = await source.poll(cursor, limit, true);
    for (const event of result.events) {
      if (signal.aborted) return;
      check(event.cursor === cursor + 1, "CURSOR");
      yield event;
      cursor = event.cursor;
    }
    if (!result.more && !signal.aborted) {
      const wake = result.wakeInMs ?? intervalMs;
      integer(wake);
      // Budget elapsed time in the caller's monotonic clock. Do not compare
      // the client's wall clock with the server's effective dates.
      const delay = Math.min(intervalMs, wake) - (performance.now() - started);
      await wait(signal, Math.max(1, Math.ceil(delay)));
    }
  }
}
/** A decision handle always refers to this evaluation, even after a replacement. */
export async function decide(source: Reader, operation: "reserve-storage", id: number) {
  check(operation === "reserve-storage");
  integer(id);
  const decision = await source.current(id);
  const ref = structuredClone(decision.ref);
  return Object.freeze({
    key: structuredClone(ref),
    answer: structuredClone(decision.answer),
    explain: () => source.explain(ref),
    without: (pool: string) => source.without(id, pool),
    async missingEvidence() {
      const current = await source.current(id);
      return current.answer.outcome === "unknown"
        ? { kind: "coverage" as const, goal: id, through: current.evidence.policy.validUntil }
        : null;
    },
    async *watch(options: WatchOptions) {
      for await (const event of watch(source, options)) {
        if (
          (event.kind === "decision" || event.kind === "receipt") &&
          event.ref.key.loc[0].lk === id
        )
          yield event;
        else if (event.kind === "review" && event.goal === id) yield event;
      }
    },
  });
}
export function findMemory(state: State, id: string) {
  label(id);
  return state.memories.find((m) => m.id === id) ?? null;
}
export function validExplanation(state: State, ref: DecisionRef) {
  validateRef(state.scope, ref);
  check(ref.key.pk <= state.sequence, "MISSING");
}

/** Try a request, a change set and a failure set on a copy of one snapshot.
 * Return only a quote and observations. No predicted key can be approved. */
export function explore(
  snapshot: State,
  goal: Goal,
  options: { changes?: Change[]; without?: string[] } = {},
) {
  const frame = new Frame(snapshot, snapshot.asOf);
  if (options.changes?.length) frame.apply(options.changes, snapshot.version);
  const s = frame.state;
  if (options.without !== undefined) {
    check(Array.isArray(options.without) && options.without.length <= limits.pools);
    const absent = new Set(options.without);
    check(absent.size === options.without.length);
    for (const id of absent) {
      code(id);
      check(
        s.offers.some((o) => o.id === id && o.region === goal.region),
        "MISSING",
      );
    }
    s.offers = s.offers.filter((o) => !absent.has(o.id));
  }
  const result = quote(s, goal, s.asOf);
  const booking = s.goals.find((r) => r.goal.id === goal.id)?.booking ?? {
    id: goal.id,
    revision: 0,
    at: null,
    pool: null,
    cents: 0,
    gb: 0,
    decision: null,
  };
  const { candidates, policy } = capture(s, goal, booking, s.asOf);
  return { at: s.asOf, candidates, policy, ...result };
}
