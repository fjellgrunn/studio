import {
  parseIndexReport,
  projectIndexCosts,
  type IndexReport,
  type IndexKind,
} from "../vendor/lib-postgresql/index-report.js";
import fixture from "../assets/index-measurement.json";
import { esc } from "./view";

const caption = (kind: IndexKind | null) =>
  kind === "narrow" ? "Narrow index" : kind === "covering" ? "Covering index" : "Keep current plan";
const ms = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ms";
const count = (n: number) => n.toLocaleString("en-US");
const percent = (v: number) =>
  (100 * v).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%";
const sample = parseIndexReport(JSON.stringify(fixture));
export class PlanLab {
  report: IndexReport = sample;
  reads = sample.horizon;
  extra = 0;
  open(source: string) {
    this.report = parseIndexReport(source);
    this.reads = this.report.horizon;
    this.extra = 0;
  }
  render() {
    const r = this.report;
    const projection = projectIndexCosts(r, this.reads, this.extra);
    const chosen = projection.rows.find((x) => x.kind === projection.preferred);
    const max = Math.max(...projection.rows.flatMap((x) => [x.original, x.projected]));
    const thresholds = projection.rows.flatMap((x) =>
      x.threshold !== null && x.threshold <= 1e8 ? [x.threshold] : [],
    );
    const reads = Array.from(
      new Set([100, 200, 500, 1000, 5000, 25000, 100000, r.horizon, this.reads, ...thresholds]),
    ).sort((a, b) => a - b);
    const basis =
      this.extra === 0 && this.reads === r.horizon ? "Original assumptions" : "Changed assumptions";
    return `<div class="di-toolbar">
     <label for="di-reads">Expected reads</label><select id="di-reads">${reads.map((n) => `<option value="${n}" ${this.reads === n ? "selected" : ""}>${count(n)}</option>`).join("")}</select>
     <label for="di-extra">Extra cost per indexed read</label><select id="di-extra">${[0, 0.25, 0.5, 1, 2, 5].map((n) => `<option value="${n}" ${this.extra === n ? "selected" : ""}>${n} ms</option>`).join("")}</select>
     <div class="di-files"><button class="text" id="di-open-plan">Open measurement</button>
     <input type="file" id="di-plan-file" hidden accept=".json,application/json" aria-label="Open an index report"><button id="di-restore-plan" class="text">Reset model</button></div></div>
     <div class="di-line di-summary"><span><b>${r === sample ? "Included run" : "Read-only file"}</b> · PostgreSQL ${esc(r.postgres)} · ${count(r.population)} rows</span><span>${r.training} observations · ${r.holdout} held-out reads per index</span></div>
     <div class="di-layout">
     <section class="di-card di-pad">
     <h2>Projected cost</h2><p class="di-sub">Each index is compared with the same queries on a separate copy of the table. Shorter bars mean lower cost.</p>
     ${projection.rows
       .map((x, i) => {
         const t = r.trials[i]!;
         const tag = x.eligible
           ? "Passes"
           : t.status === "eligible" || t.status === "benefit"
             ? "Below target"
             : "Blocked · " + esc(t.status);
         return `<div class="di-option">
        <div class="di-line"><h3>${caption(x.kind)}</h3><span class="di-tag ${x.eligible ? "" : "di-unchanged"}">${tag}</span></div>
        <div class="di-meter"><span>Current</span><div><i style="width:${(100 * x.original) / max}%"></i></div><b>${ms(x.original)}</b></div>
        <div class="di-meter"><span>Indexed</span><div><i style="width:${(100 * x.projected) / max}%"></i></div><b>${ms(x.projected)}</b></div>
        <p class="di-sub">${x.benefit >= 0 ? percent(x.benefit) + " lower" : percent(-x.benefit) + " higher"} total cost. ${x.threshold === null || x.threshold > 100000000 ? "The target is out of reach in this model." : `The target requires ${count(x.threshold)} reads.`}</p>
        </div>`;
       })
       .join("")}
     <details><summary>What does the model include?</summary>
     <p>The measured mean read time is multiplied by the read count. Each alternative also pays for exploration, its own build and storage. Extra cost lets you model additional time per indexed read. The original run had no production writers or network traffic.</p>
     <p>Both temporary indexes were removed. The model preserves any measured latency, lock, lag or storage rejection.</p></details>
     </section>
     <section class="di-card"><div class="di-cap"><div class="di-line"><span>Dry run</span><span>${basis}</span></div>
     <h2 id="di-preferred">${caption(projection.preferred)}</h2>
     <p>${chosen ? `The largest projected saving is ${percent(chosen.benefit)} over ${count(this.reads)} reads.` : `Neither index meets all conditions at ${count(this.reads)} reads.`} The required saving is ${percent(r.minBenefit)}.</p></div>
     <div class="di-pad"><h3>Measured latency</h3>
     <p class="di-sub">95th percentile across each paired run.</p>
     <div class="di-facts di-measured"><div><span>Index</span><span>Current</span><span>Indexed</span></div>
      ${r.trials.map((t) => `<div><b>${t.kind === "narrow" ? "Narrow" : "Covering"}</b><span>${ms(t.originalP95Ms)}</span><span>${ms(t.p95Ms)}</span></div>`).join("")}</div>
     <h3>Build and storage</h3>
     <div class="di-facts di-measured"><div><span>Index</span><span>Build</span><span>Size</span></div>
     ${r.trials.map((t) => `<div><b>${t.kind === "narrow" ? "Narrow" : "Covering"}</b><span>${ms(t.buildMs)}</span><span>${count(Math.ceil(t.bytes / 1024))} KiB</span></div>`).join("")}</div>
     <p>Exploration took ${ms(r.explorationMs)}. The original optimizer result for ${count(r.horizon)} reads was <b>${caption(r.recommended).toLowerCase()}</b>.</p>
     <details><summary>Reproduce the measurement</summary>
     <p>In the Decisions source directory, run</p><pre tabindex="0" aria-label="Run the PostgreSQL comparison"><code>npm run --silent lab -- --measure &gt; measurement.json</code></pre>
     <p>Choose <b>Open measurement</b> to inspect the new JSON locally. This example uses synthetic records in an isolated PostgreSQL database.</p></details>
     </div></section>
     </div>`;
  }
}
