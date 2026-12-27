// Generated from @fjell/lib-postgresql/report (Apache-2.0). Run node scripts/sync-index-report.mjs to update.
export type IndexKind = "narrow" | "covering";
export interface IndexTrial {
    kind: IndexKind;
    status: "eligible" | "benefit" | "regression" | "storage" | "lock" | "lag";
    meanMs: number;
    p95Ms: number;
    originalMeanMs: number;
    originalP95Ms: number;
    bytes: number;
    buildMs: number;
    fixedMs: number;
}
export interface IndexReport {
    format: "fjell.decisions.index-lab/1";
    postgres: string;
    population: number;
    training: number;
    holdout: number;
    horizon: number;
    minBenefit: number;
    generation: 0;
    temporaryIndexesRemaining: 0;
    explorationMs: number;
    recommended: IndexKind | null;
    trials: IndexTrial[];
}
/** Sensitivity analysis for the loopback fixture (no writes or egress).
 * Never override a latency, lock, storage or lag rejection. It is safe to
 * vary the benefit test while holding all other measurements fixed. */
export declare function projectIndexCosts(report: IndexReport, reads: number, extraMsPerRead?: number): {
    reads: number;
    extraMsPerRead: number;
    rows: {
        kind: IndexKind;
        original: number;
        projected: number;
        benefit: number;
        threshold: number | null;
        eligible: boolean;
    }[];
    preferred: IndexKind | null;
};
export declare function parseIndexReport(source: string): IndexReport;
