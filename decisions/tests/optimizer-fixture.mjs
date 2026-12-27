// Fixed timings exercise policy arithmetic deterministically. The separate
// PostgreSQL replay example collects timings from actual isolated datasets.
export const policy = {
  minReads: 3,
  minHoldout: 4,
  minBenefit: 0.15,
  hysteresis: 0.1,
  cooldown: 2,
  retireAfter: 2,
  maxTailRatio: 1.2,
  maxTailMs: 50,
  maxLockMs: 100,
  maxLagMs: 5,
  maxBytes: 1048576,
  maxTrials: 8,
  horizon: 1000,
  storageMsPerMiB: 2,
  egressMsPerMiB: 10,
};
export function trial(override = {}) {
  const scope = Symbol();
  const catalog = {
    model: "pool",
    fields: ["id", "region", "cents", "gb", "notes"],
    unique: ["id"],
  };
  const events = [1, 2, 3].map((request) => ({
    model: "pool",
    operation: "all",
    request,
    sequence: 1,
    latencyMs: 10,
    bytes: 120,
    cardinality: 2,
    total: 2,
    predicates: [{ field: "region", operator: "eq" }],
    projection: ["id", "cents", "gb"],
    order: [
      { field: "cents", direction: "ASC" },
      { field: "id", direction: "ASC" },
    ],
    parents: [],
    pagination: { limited: true, offset: false },
  }));
  const lab = {
    scope,
    isolated: true,
    readOnly: true,
    supports: ["covering"],
    async run(plan, compare) {
      for (let request = 4; request <= 7; request++) {
        const answer = {
          scope,
          binding: "named-pool/" + request,
          revision: 2,
          records: [{ id: 0 }, { id: 1 }],
          cursor: null,
        };
        compare({
          request,
          original: { answer, ms: 10 },
          candidate: { answer: { ...answer, ...override.answer }, ms: override.ms ?? 1 },
        });
      }
      return {
        estimateMs: 1,
        buildMs: override.buildMs ?? 8,
        storageBytes: 8192,
        lockMs: 1,
        lagMs: 0,
        writeMs: 0.1,
        invalidationMs: 0,
        egressBytes: 0,
      };
    },
  };
  return {
    id: "storage-read",
    goal: 0,
    workloadRevision: 2,
    epoch: 1,
    validUntil: Date.now() + 60000,
    scope,
    catalog,
    events,
    policy,
    lab,
  };
}
