import { type DecisionHost, studyAccess } from "./host.js";
import {
  Optimizer,
  type Lab,
  type Policy as CostPolicy,
  type Catalog,
  type Observation,
  type Trace,
  type Costs,
  type Answer,
  type Plan,
} from "@fjell/optimizer";
import type { Projection, Key } from "@fjell/schema";
import { check, integer, label, stamp, object } from "./model.js";
import type { DecisionRef } from "./model.js";

export interface Workload {
  /** A fresh runtime authority, shared only by this observation stream and its isolated laboratory. */
  scope: symbol;
  catalog: Catalog;
  policy: CostPolicy;
  events: readonly Observation[];
  lab: Lab;
}
export interface StudyInput extends Workload {
  id: string;
  epoch: number;
  goal: number;
  validUntil: number;
  workloadRevision: number;
}
export interface Study {
  id: string;
  epoch: number;
  ref: DecisionRef;
  bookingRevision: number;
  workloadRevision: number;
  observedAt: number;
  validUntil: number;
  policy: CostPolicy;
  trace: Trace;
  recommendation: Plan["kind"] | null;
}
export type Retirement = "superseded" | "decision" | "booking" | "expired" | "workload";
export interface StudyRecord {
  study: Study;
  retired: { at: number; reason: Retirement } | null;
}
export function validateStudy(input: StudyInput) {
  label(input.id);
  integer(input.epoch, 1);
  integer(input.goal);
  integer(input.workloadRevision, 1);
  stamp(input.validUntil);
  check(
    typeof input.scope === "symbol" &&
      input.scope === input.lab.scope &&
      input.lab.isolated === true &&
      input.lab.readOnly === true,
    "DENIED",
  );
  check(input.events.length <= 4096, "LIMIT");
}
/** Dry run only. No canary adapter, live DDL, raw rows or query text is persisted. */
export async function comparePlans(input: Workload, epoch: number) {
  const { scope, catalog, policy, events, lab } = input;
  check(
    typeof scope === "symbol" &&
      scope === lab.scope &&
      lab.isolated === true &&
      lab.readOnly === true,
    "DENIED",
  );
  integer(epoch, 1);
  object(policy, [
    "minReads",
    "minHoldout",
    "minBenefit",
    "hysteresis",
    "cooldown",
    "retireAfter",
    "maxTailRatio",
    "maxTailMs",
    "maxLockMs",
    "maxLagMs",
    "maxBytes",
    "maxTrials",
    "horizon",
    "storageMsPerMiB",
    "egressMsPerMiB",
  ]);
  check(Array.isArray(events) && events.length <= 4096, "LIMIT");
  const controller = new Optimizer({ scope, catalog, policy, mode: "dry-run" });
  const trace = await controller.step(scope, epoch, events, lab);
  check(
    trace.generation === 0 &&
      (trace.action === "abstain" || trace.action === "recommend" || trace.action === "abort"),
    "CORRUPT",
  );
  const proposal = controller.proposal();
  check((trace.action === "recommend") === (proposal !== null), "CORRUPT");
  return { trace, proposal };
}
export interface PlacementReader {
  view(
    key: Key,
    name: string,
    requiredRevision: number,
  ): Promise<{ revision: number; value: Projection | null }>;
}
export interface PlacementReplay {
  scope: symbol;
  /** Independent SQL reference at the same authorized revision as the placement reader. */
  reference: (
    key: Key,
    view: string,
    revision: number,
  ) => Promise<{ revision: number; value: Projection | null }>;
  isolated: PlacementReader;
  view: string;
  revision: number;
  binding: string;
  holdout: readonly { request: number; key: Key }[];
  costs: () => Promise<Costs>;
}
/** The adapter must point to an isolated read-only copy, with cache warming off. */
export function placementLab(input: PlacementReplay): Lab {
  const { scope, reference, isolated, view, revision, binding, costs } = input;
  label(view);
  label(binding);
  integer(revision, 1);
  integer(input.holdout.length, 2, 256);
  const holdout = structuredClone(input.holdout);
  async function measure(key: Key, read: PlacementReplay["reference"]) {
    const identity = structuredClone(key);
    const start = performance.now();
    const got = await read(identity, view, revision);
    const ms = performance.now() - start;
    check(got.revision === revision, "CONFLICT");
    const answer: Answer = {
      scope,
      binding,
      revision: got.revision,
      records: got.value ? [structuredClone(got.value)] : [],
      cursor: null,
    };
    return { answer, ms };
  }
  return {
    scope,
    readOnly: true,
    isolated: true,
    supports: ["placement"],
    async run(plan, compare) {
      check(plan.kind === "placement");
      for (const { request, key } of holdout) {
        integer(request, 1);
        const original = await measure(key, reference);
        const candidate = await measure(key, (k, name, rev) => isolated.view(k, name, rev));
        compare({ request, original, candidate });
      }
      return costs();
    },
  };
}

/** Run outside the store, then validate the same proposal before saving the
 * measurement. No trial can silently acquire a write capability. */
export async function study(host: DecisionHost, request: StudyInput): Promise<Study> {
  const input: StudyInput = {
    id: request.id,
    epoch: request.epoch,
    goal: request.goal,
    validUntil: request.validUntil,
    workloadRevision: request.workloadRevision,
    scope: request.scope,
    catalog: structuredClone(request.catalog),
    events: structuredClone(request.events),
    policy: structuredClone(request.policy),
    lab: request.lab,
  };
  validateStudy(input);

  const access = studyAccess.get(host);
  check(access, "DENIED");
  const base = await access.base(input.goal, input.validUntil);
  const result = await comparePlans(input, input.epoch);
  return access.save(
    {
      id: input.id,
      epoch: input.epoch,
      ref: base.ref,
      bookingRevision: base.booking,
      workloadRevision: input.workloadRevision,
      policy: input.policy,
      validUntil: Math.min(base.coverage, input.validUntil),
      trace: result.trace,
      recommendation: result.proposal?.kind ?? null,
    },
    base.version,
  );
}
export async function reviewStudy(
  host: DecisionHost,
  id: string,
  epoch: number,
): Promise<StudyRecord> {
  return (await host.reviewStudy(id, epoch)) as StudyRecord;
}
