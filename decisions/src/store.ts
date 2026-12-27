import { Frame } from "./frame.js";
import {
  DecisionHost,
  type Access,
  type Operation,
  type Work,
  type Principal,
  type Repository,
} from "./host.js";
import { DecisionError, check, integer, label, stamp, type Seed, type Change } from "./model.js";
import { initial, encode, decode, append, refresh, history } from "./image.js";
export type { Access, Operation, Disclosure } from "./host.js";

export interface StoredScope {
  /** Opaque version of these exact bytes. Never re-use it for another scope. */
  token: string;
  body: string;
}

/** A single atomic publication per authorized scope. A null token is create-only.
 * False means a known lost race. All other errors, including uncertain
 * acknowledgements, must propagate to the caller. */
export interface DecisionStore {
  readonly backend: string;
  readonly maxBytes: number;
  load(scope: string): Promise<StoredScope | null>;
  commit(scope: string, token: string | null, body: string): Promise<boolean>;
}

/** Application-owned small scopes. Every writer of inputs, policy, capacity
 * and receipts must use this authority. A read over external rows is advisory. */
export class StoredDecisions extends DecisionHost {
  constructor(store: DecisionStore, access: Access, clock: () => number = Date.now) {
    super(access, new ScopeRepository(store, clock));
  }
}

class ScopeRepository implements Repository {
  readonly #store: DecisionStore;
  readonly #clock: () => number;
  constructor(store: DecisionStore, clock: () => number) {
    check(
      typeof store?.load === "function" &&
        typeof store.commit === "function" &&
        typeof clock === "function",
    );
    integer(store.maxBytes, 1);
    this.#store = store;
    this.#clock = clock;
  }
  async initialize(who: Principal, input: Seed) {
    const { scope, actor } = who;
    await who.permission("initialize");
    const f = Frame.initialize(scope, input, this.#clock());
    const image = initial(f);
    append(image, f, actor, input);
    const body = encode(image, this.#store.maxBytes);
    await who.permission("initialize");
    check((await this.#store.commit(scope, null, body)) === true, "CONFLICT");
    return structuredClone(f.state);
  }

  async visit<T>(
    who: Principal,
    op: Operation,
    work: Work<T>,
    source: Change[] | null = null,
  ): Promise<T> {
    const { scope, actor } = who;
    for (let attempt = 0; attempt < 12; attempt++) {
      await who.permission(op);
      const row = await this.#store.load(scope);
      check(row, "MISSING");
      check(typeof row.token === "string" && row.token.length > 0, "CORRUPT");
      const image = decode(row.body, scope, this.#store.maxBytes);
      const f = new Frame(image.state, this.#clock());
      f.advance();
      refresh(image, f);
      const epoch = f.state.policy.epoch;
      const result = await work(history(image, f), f);
      if (epoch !== f.state.policy.epoch || f.delta.decisions.length || f.delta.receipts.length)
        refresh(image, f);
      const changed = f.state.version !== image.state.version;
      if (changed) append(image, f, actor, source);
      const next = changed ? encode(image, this.#store.maxBytes) : null;
      await who.permission(op);
      if (next === null) return structuredClone(result);
      if (f.delta.receipts.length) {
        const checked = stamp(this.#clock());
        check(checked >= f.now, "CLOCK");
        // Re-evaluate after a slow authorization or serialization crosses an
        // effective-time boundary. The authority is the host observation.
        if (f.state.nextBoundary !== null && checked >= f.state.nextBoundary) continue;
      }
      const applied = await this.#store.commit(scope, row.token, next);
      if (applied === true) return structuredClone(result);
      check(applied === false, "CORRUPT");
      // On contention discard the complete frame. Re-read inputs, prior
      // receipts and live rights. Never resubmit a previously computed edit.
    }
    throw new DecisionError("CONFLICT");
  }
}

/** Read a fixed, trusted edition without advancing time or exposing an approval path.
 * The host chooses the storage location and resolves it only after checking access. */
export async function inspectArchive(
  access: Access,
  read: (scope: string) => Promise<{ body: string } | null>,
) {
  const { scope, actor, authorize } = access;
  label(scope);
  label(actor);
  check(typeof authorize === "function" && typeof read === "function");
  const permitted = async () =>
    check((await authorize({ scope, actor, operation: "read" })) === true, "DENIED");
  await permitted();
  const row = await read(scope);
  check(row, "MISSING");
  const { state, receipts, events, withdrawals, decisions } = decode(
    row.body,
    scope,
    12 * 1024 * 1024,
  );
  await permitted();
  return { state, receipts, events, withdrawals, decisions };
}
