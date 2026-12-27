// Generated from @fjell/lib-postgresql/report (Apache-2.0). Run node scripts/sync-index-report.mjs to update.
// The report format is preserved so saved Studio measurements remain readable.
function check(ok, code = "INVALID") {
    if (!ok)
        throw Object.assign(new TypeError(code), { code });
}
function integer(n, min = 0, max = Number.MAX_SAFE_INTEGER) {
    check(Number.isSafeInteger(n) && n >= min && n <= max);
}
function object(value, fields) {
    check(value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value).length === fields.length &&
        fields.every((k) => Object.hasOwn(value, k)));
}
function finite(n, max = 86400000) {
    check(typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max);
}
/** Sensitivity analysis for the loopback fixture (no writes or egress).
 * Never override a latency, lock, storage or lag rejection. It is safe to
 * vary the benefit test while holding all other measurements fixed. */
export function projectIndexCosts(report, reads, extraMsPerRead = 0) {
    integer(reads, 1, 100000000);
    finite(extraMsPerRead, 10000);
    const rows = report.trials.map((t) => {
        const original = t.originalMeanMs * reads;
        const perRead = t.meanMs + extraMsPerRead;
        const projected = t.fixedMs + perRead * reads;
        const benefit = 1 - projected / original;
        const allowed = t.status === "eligible" || t.status === "benefit";
        const saving = t.originalMeanMs * (1 - report.minBenefit) - perRead;
        const threshold = allowed && saving > 0 ? Math.max(1, Math.ceil(t.fixedMs / saving)) : null;
        const eligible = allowed && projected <= original * (1 - report.minBenefit) && benefit > 0;
        return { kind: t.kind, original, projected, benefit, threshold, eligible };
    });
    let preferred = null, best = 0;
    for (const row of rows)
        if (row.eligible && row.benefit > best) {
            best = row.benefit;
            preferred = row.kind;
        }
    return { reads, extraMsPerRead, rows, preferred };
}
export function parseIndexReport(source) {
    check(typeof source === "string" && source.length <= 32768, "LIMIT");
    let r;
    try {
        r = JSON.parse(source);
    }
    catch {
        check(false);
    }
    object(r, [
        "format",
        "postgres",
        "population",
        "training",
        "holdout",
        "horizon",
        "minBenefit",
        "generation",
        "temporaryIndexesRemaining",
        "explorationMs",
        "recommended",
        "trials",
    ]);
    check(r.format === "fjell.decisions.index-lab/1" &&
        r.generation === 0 &&
        r.temporaryIndexesRemaining === 0);
    check(typeof r.postgres === "string" && /^(16|17)\.[0-9]{1,4}$/.test(r.postgres));
    integer(r.population, 1, 100000000);
    integer(r.training, 1, 10000);
    integer(r.holdout, 1, 10000);
    integer(r.horizon, 1, 100000000);
    finite(r.minBenefit, 1);
    finite(r.explorationMs);
    check(Array.isArray(r.trials) && r.trials.length === 2);
    for (const t of r.trials) {
        object(t, [
            "kind",
            "status",
            "meanMs",
            "p95Ms",
            "originalMeanMs",
            "originalP95Ms",
            "bytes",
            "buildMs",
            "fixedMs",
        ]);
        check(t.kind === "narrow" || t.kind === "covering");
        check(["eligible", "benefit", "regression", "storage", "lock", "lag"].includes(t.status));
        integer(t.bytes, 1);
        finite(t.meanMs);
        finite(t.p95Ms);
        finite(t.originalMeanMs);
        finite(t.originalP95Ms);
        finite(t.buildMs);
        finite(t.fixedMs);
        check(t.fixedMs + 1e-6 >= t.buildMs + r.explorationMs && t.originalMeanMs >= 0.000001);
    }
    check(new Set(r.trials.map((trial) => trial.kind)).size === 2);
    const model = projectIndexCosts(r, r.horizon);
    check(model.preferred === r.recommended);
    for (const row of model.rows)
        check(row.eligible === r.trials.some((t) => t.kind === row.kind && t.status === "eligible"));
    return r;
}
