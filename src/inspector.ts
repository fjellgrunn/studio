import { PlanLab } from "./index-plans";
import {
  actions,
  advanceInquiry,
  explore,
  inspect,
  knownAt,
  parseInspection,
  reassessReceipt,
  reasons,
  reference,
  type Answer,
  type Change,
  type Comparison,
  type Inspection,
  type Inquiry,
  type LocalDecisions,
  type Notice,
  type State,
} from "../decisions/src/index";
import { session, scenarios, expiry, inquiry, runQuestions } from "./decisions";
import { esc, code } from "./view";

const currency = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const price = (cents: number | null) => (cents === null ? "—" : currency.format(cents / 100));
const number = (id: number | null) => (id === null ? "New" : "D" + String(id).padStart(3, "0"));
const instant = (at: number) => new Date(at).toISOString().slice(11, 16);
const outcome = (a: Answer | null) =>
  !a
    ? "New request"
    : a.pool
      ? esc(a.pool) + " · " + price(a.cents)
      : a.outcome === "unavailable"
        ? "No match"
        : a.outcome === "revoked"
          ? "Revoked"
          : "Unknown";
type Scenario = keyof typeof scenarios;
const names: Record<Scenario, string> = {
  block: "Block Helsinki",
  late: "Report a past Helsinki hold",
  release: "Remove Helsinki hold",
  cheaper: "Add Amsterdam at €6",
  abroad: "Cut the US price to €2",
  gap: "Lose policy coverage",
  complete: "Restore policy coverage",
  deny: "Revoke approval rights",
  allow: "Restore approval rights",
};
function choices(s: State): Scenario[] {
  const opts: Scenario[] = [s.holds.some((h) => h.pool === "HEL") ? "release" : "block"];
  if (!s.holds.some((h) => h.pool === "HEL")) opts.push("late");
  if (!s.offers.some((o) => o.id === "AMS")) opts.push("cheaper");
  if (s.offers.some((o) => o.id === "IAD" && o.cents === 300)) opts.push("abroad");
  opts.push(s.policy.complete ? "gap" : "complete", s.policy.enabled ? "deny" : "allow");
  return opts;
}
function list(report: Inspection, selected: number, before: string, after: string) {
  return `<div class="di-list" aria-label="Compare reservations" role="group">
 <div class="di-grid di-columns" aria-hidden="true"><span>Reservation</span><span>${before}</span><span>${after}</span><span>Effect</span></div>
 ${report.rows
   .map(
     (
       r,
     ) => `<button id="di-row-${r.goal.id}" aria-pressed="${r.goal.id === selected}" class="di-grid di-row" data-id="${r.goal.id}">
 <span><b>#${r.goal.id} · ${r.goal.gb} GB</b><small>${esc(r.goal.region)} · ${price(r.goal.ceilingCents)} cap</small></span>
 <span><span class="di-mini">${before}</span>${outcome(r.before)}</span>
 <span><span class="di-mini">${after}</span><b>${outcome(r.after)}</b></span>
 <span class="di-tag di-${r.action}">${actions[r.action]}</span></button>`,
   )
   .join("")}
 </div>`;
}
function explanation(row: Comparison) {
  if (row.reason) return reasons[row.reason] + ".";
  return "The change leaves this decision valid.";
}
function bar(row: Comparison, caption: string) {
  return `<div class="di-cap"><div class="di-line"><span>${number(row.decision)} · Reservation ${row.goal.id}</span><span>${caption}</span></div>
 <h2>${outcome(row.before)} <span aria-label="becomes">→</span> ${outcome(row.after)}</h2><p>${explanation(row)}</p></div>`;
}
function saved(row: Comparison) {
  const b = row.booking;
  return `<p>Stored at revision ${b.revision} · ${b.pool ? esc(b.pool) + " " + price(b.cents) : "No assignment"}.</p>`;
}
function simulation(
  state: State,
  row: Comparison,
  changes: Change[],
  gb: number,
  cents: number,
  absent: string,
) {
  const request = { ...row.goal, gb, ceilingCents: cents };
  const result = explore(state, request, { changes, without: absent ? [absent] : [] });
  return `<b>${outcome(result.answer)}</b> · Fallback ${outcome(result.fallback)}<br>
 Minimum cap ${price(result.minimumCents)} · Two alternatives ${price(result.resilientCents)}`;
}
function detail(
  host: LocalDecisions,
  s: State,
  row: Comparison,
  changes: Change[],
  applied: boolean,
  showOriginal: boolean,
) {
  const id = row.goal.id;
  const current = s.goals.find((r) => r.goal.id === id)!;
  const ref = reference(s.scope, id, row.decision!);
  const past = host.explain(ref);
  const receipt =
    current.booking.decision === null
      ? null
      : host.explain(reference(s.scope, id, current.booking.decision)).receipt;
  const audit = receipt ? reassessReceipt(receipt, s) : null;
  const correction = audit?.needsReview
    ? `<div class="di-correction"><h3>Late correction</h3>
 <p>At ${instant(audit.approvedAt)} UTC the receipt recorded ${outcome(audit.recorded)}.
 With the hold known at ${instant(audit.knownAt)}, the same request would have selected ${outcome(audit.corrected)}.
 The stored assignment has not moved.</p></div>`
    : "";
  const q = explore(s, row.goal, { changes });
  const facts = showOriginal ? past.decision.evidence : q;
  const verdicts = {
    region: "Out of region",
    capacity: "Too small",
    price: "Over cap",
    eligible: "Eligible",
    unknown: "Unverified",
    hold: "On hold",
  };
  const chosen = showOriginal ? past.replayed.pool : q.answer.pool;
  const label = applied ? "Current" : "Preview";
  const available = q.answer.outcome !== "unknown" && q.answer.outcome !== "revoked";
  const line = !available
    ? "The current evidence or grant cannot support a price quote."
    : q.minimumCents === null
      ? "No pool has sufficient eligible capacity."
      : `One eligible pool requires ${price(q.minimumCents)}. ${
          q.resilientCents === null
            ? "A second option is unavailable."
            : `A second option requires ${price(q.resilientCents)}${q.extraCents ? ` (+${price(q.extraCents)})` : ""} per month.`
        }`;
  const numbers =
    q.answer.pool === null
      ? ""
      : `<p>If ${esc(q.answer.pool)} fails at this cap, ${q.fallback.pool ? outcome(q.fallback) + " qualifies" : "no other pool qualifies"}.</p>`;
  return `<section class="di-card di-focus" aria-label="Decision evidence">${bar(row, label)}
 <div class="di-pad">
 ${correction}<div class="di-line"><h3>Evidence</h3><div class="di-switch" role="group" aria-label="Evidence snapshot"><button id="di-original" aria-pressed="${showOriginal}">${number(row.decision)}</button><button id="di-trial" aria-pressed="${!showOriginal}">${label}</button></div></div>
 <p class="di-sub">Grant ${facts.policy.enabled ? "active" : "revoked"} · ${facts.policy.complete ? "Covered until " + instant(facts.policy.validUntil) + " UTC" : "Coverage unknown"}</p>
 <div class="di-facts"><div><span>Pool</span><span>Free</span><span>Price</span><span>Result</span></div>
 ${facts.candidates.map((c) => `<div class="${c.id === chosen ? "di-chosen" : ""}"><b>${esc(c.id)}</b><span>${c.available} GB</span><span>${price(c.cents)}</span><span>${c.id === chosen ? "Selected" : verdicts[c.verdict]}</span></div>`).join("")}</div>
 <h3>Fallback cost</h3><p>${line}</p>${numbers}
 <details class="di-sim"><summary>Try a different request or outage</summary>
 <p>Use the ${label.toLowerCase()} catalogue. These edits stay in the comparison.</p>
 <div class="di-form">
 <label>Size (GB)<select id="di-size">${[32, 64, 128, 256, 512].map((n) => `<option ${n === row.goal.gb ? "selected" : ""}>${n}</option>`).join("")}</select></label>
 <label>Monthly cap<select id="di-budget">${[500, 600, 700, 800, 900, 1000, 1200, 1600].map((n) => `<option value="${n}" ${n === row.goal.ceilingCents ? "selected" : ""}>${price(n)}</option>`).join("")}</select></label>
 <label>Outage<select id="di-outage"><option value="">None</option>${q.candidates
   .filter((o) => o.region === row.goal.region)
   .map((o) => `<option>${esc(o.id)}</option>`)
   .join("")}</select></label></div>
 <p role="status" id="di-variant">${simulation(s, row, changes, row.goal.gb, row.goal.ceilingCents, "")}</p>
 </details>
 <details><summary>Replay ${number(row.decision)} with original evidence</summary>
 <p>Replayed ${outcome(past.replayed)}. ${past.withdrawal ? `Replaced by ${number(past.withdrawal.successor)}.` : "This decision is still current."}</p>
 ${code(past, "Stored explanation")}</details>
 ${current.booking.decision !== null ? `<details><summary>Receipt for revision ${current.booking.revision}</summary>${code(receipt, "Booking receipt")}</details>` : ""}
 </div></section>`;
}
function eventLine(e: Notice) {
  switch (e.kind) {
    case "decision":
      return `${number(e.ref.key.pk)} · ${reasons[e.reason]} · ${outcome(e.answer)}`;
    case "review":
      return `Reservation ${e.goal} · Review ${e.review ? "opened" : "cleared"}`;
    case "receipt":
      return `${number(e.ref.key.pk)} · Saved revision ${e.revision}`;
    case "memory":
      return `Retired memory · ${esc(e.id)}`;
    default:
      return esc(e.kind);
  }
}
function history(host: LocalDecisions, s: State, changes: Change[]) {
  const memories = changes.length ? host.preview(changes).memories : [];
  const events = host.poll(Math.max(0, s.cursor - 25), 25).events.reverse();
  const trail = host
    .memoryTrace("estimate")
    .map(
      (m) =>
        `<p><b>${esc(m.id)}</b> ← ${m.sources
          .map((r) => number(r.key.pk))
          .concat(m.parents.map(esc))
          .join(", ")} ·
    Recorded ${instant(m.recordedAt)} UTC · ${m.retiredAt === null ? "Active" : "Retired " + instant(m.retiredAt) + " UTC"}</p>`,
    )
    .join("");
  return `<div class="di-history">
 <details><summary>Memory dependencies · ${s.memories.length} active</summary>
 ${
   s.memories
     .map(
       (m) =>
         `<p><b>${esc(m.id)}</b> ← ${m.sources
           .map((r) => number(r.key.pk))
           .concat(m.parents.map(esc))
           .join(
             ", ",
           )} · ${esc(m.text)} ${memories.includes(m.id) ? "<strong>Will retire</strong>" : ""}</p>`,
     )
     .join("") || "<p>No active memories remain.</p>"
 }</details>
 <details><summary>Trace the original estimate</summary>${trail}</details>
 <details><summary>Latest events · cursor ${s.cursor}</summary>
 ${events.map((e) => `<p><b>${e.cursor}</b> · ${eventLine(e)}</p>`).join("")}</details>
 </div>`;
}

function inquiryPanel(q: Inquiry) {
  const facts = knownAt(q, q.at);
  const p = q.plan;
  const result =
    p.answer === "yes"
      ? "Two pools qualify"
      : p.answer === "no"
        ? "Fewer than two qualify"
        : p.answer === "none"
          ? "No pool qualifies"
          : p.answer
            ? esc(p.answer) + " is cheapest"
            : p.next
              ? "Ask " + esc(p.next) + " next"
              : "More evidence needed";
  const w = p.witness;
  const note =
    p.answer !== null
      ? "The remaining unknowns cannot change the answer. The agent stopped asking."
      : p.next
        ? `Starting with ${esc(p.next)}, the planner can settle ${p.resolved} of ${p.cases} possible cases within budget.`
        : p.extra
          ? `The planner cannot pay for another useful answer. At least ${p.extra} more credit${p.extra === 1 ? "" : "s"} could help.`
          : "The permitted questions cannot settle the goal.";
  return `<div class="di-toolbar"><label for="di-objective">Goal</label>
 <select id="di-objective"><option value="resilient" ${q.spec.objective === "resilient" ? "selected" : ""}>Are two pools available?</option><option value="cheapest" ${q.spec.objective === "cheapest" ? "selected" : ""}>Which pool is cheapest?</option></select>
 <button id="di-run" ${!p.next ? "disabled" : ""}>Run agent</button><button class="outline" id="di-ask" ${!p.next ? "disabled" : ""}>Ask once</button><button id="di-restart" class="text">Restart</button></div>
 <div class="di-layout">
 <section class="di-card"><div class="di-pad">
 <div class="di-line"><h2>Pool owners</h2><b>${instant(q.at)} UTC</b></div>
 <p class="di-sub">Each owner can confirm availability for 64 GB in the EU at up to €12 a month.</p>
 <div class="di-facts di-owners"><div><span>Pool</span><span>Price</span><span>Cost</span><span>Last reply</span></div>
 ${q.spec.catalogue
   .map((o) => {
     const report = q.reports.find((r) => r.ticket.pool === o.id);
     const value = facts[o.id];
     const status = !report
       ? "Unasked"
       : value === undefined
         ? "Expired"
         : value === null
           ? "Unknown"
           : value
             ? "Open"
             : "Closed";
     return `<div class="${p.next === o.id ? "di-chosen" : ""}"><b>${esc(o.id)}</b><span>${price(o.cents)}</span><span>${o.cost} cr</span><span>${status}${report && value !== undefined ? `<small>until ${instant(report.claim.until)}</small>` : ""}</span></div>`;
   })
   .join("")}</div>
 <div class="di-line"><span><b>${q.spent} / ${q.limit} credits spent</b><br>Answers expire independently.</span>
 <button id="di-tick" class="outline" ${q.at >= expiry ? "disabled" : ""}>Advance to 09:05</button></div>
 <details><summary>Owner replies · ${q.reports.length}</summary>${code(q.reports, "Most recent reply per pool")}</details>
 </div></section>
 <section class="di-card"><div class="di-cap"><div class="di-line"><span>Planner</span><span>${q.limit - q.spent} credits left</span></div><h2>${result}</h2><p>${note}</p></div>
 <div class="di-pad">
 ${
   p.options.length
     ? `<h3>Cases settled by first question</h3>
 <p class="di-sub">Each count includes the best affordable follow-up questions. Every compatible case counts once.</p>
 ${p.options.map((o) => `<div class="di-meter"><b>${esc(o.next)}</b><div><i style="width:${(100 * o.resolved) / p.cases}%"></i></div><span>${o.resolved} / ${p.cases}</span></div>`).join("")}`
     : ""
 }
 ${
   w
     ? `<h3>Why ask about ${esc(w.focus)}?</h3>
 <p>${Object.entries(w.assumptions)
   .map(([id, open]) => `Assume ${esc(id)} is ${open ? "open" : "closed"}. `)
   .join(
     "",
   )}If ${esc(w.focus)} is open, the answer is <b>${esc(w.open)}</b>. If closed, it is <b>${esc(w.closed)}</b>.</p>`
     : ""
 }
 ${p.extra && p.next === null ? `<button id="di-fund">Add ${p.extra} credit${p.extra === 1 ? "" : "s"}</button>` : ""}
 ${p.answer && q.at < expiry ? "<p>Advance the clock to check whether the answer still holds.</p>" : ""}
 <details><summary>Inspect the plan</summary>${code(p, "Plan")}</details></div></section></div>`;
}
function download(report: Inspection) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2) + "\n"], { type: "application/json" }),
  );
  a.download = "fjell-decisions-v" + report.version + ".json";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function intro(questions: boolean, imported: boolean, plans: boolean) {
  return `<div class="di-intro"><div><div class="eyebrow">${plans ? "PostgreSQL · Read-only analysis" : imported ? "Read-only file" : "Synthetic data · Local session"}</div>
 <h1 id="di-title" tabindex="-1">${plans ? "Index alternatives" : questions ? "Budgeted inquiry" : "Affected decisions"}</h1></div>
 <div class="tabs" role="group" aria-label="Decision tools"><button id="di-impact" aria-pressed="${!questions && !plans}">Impact</button><button id="di-inquiry" aria-pressed="${questions}">Inquiry</button><button id="di-plans" aria-pressed="${plans}">Plans</button></div></div>
 <p class="di-lead">${
   plans
     ? "Estimate how many reads justify building an index. The comparison uses a measured PostgreSQL run."
     : questions
       ? "The agent spends credits on owner replies and stops when the evidence settles the goal."
       : imported
         ? "Inspect this comparison offline. The file contains no live connection or approval controls."
         : "Compare storage reservations before and after a change. Each request prefers the cheapest eligible pool."
 }</p>`;
}

export function mountInspector(panel: HTMLElement, announce: HTMLElement) {
  let host = session(),
    selected = 0,
    scenario: Scenario = "block",
    original = false;
  let applied: Inspection | null = null,
    imported: Inspection | null = null;
  let plans = false,
    lab = new PlanLab();
  let questions = false,
    q = inquiry(),
    message = "",
    fileVersion = 0;
  let lastReceipt: { id: number; pk: number; request: string } | null = null;
  let shown: Inspection;
  function reset() {
    host = session();
    lab = new PlanLab();
    scenario = "block";
    imported = applied = lastReceipt = null;
    q = inquiry();
    selected = 0;
    original = false;
    fileVersion++;
    message = "Session reset.";
    render();
  }
  function toolbar(s: State, report: Inspection) {
    const changes = report.rows.filter((r) => r.action !== "unchanged").length;
    const count = `${changes} of ${report.rows.length} affected · ${report.affectedMemories} memor${report.affectedMemories === 1 ? "y" : "ies"} ${applied && !imported ? "retired" : "to retire"}`;
    if (imported)
      return `<div class="di-toolbar"><b>Read-only · v${report.version}</b><span>${new Date(report.at).toISOString()}</span><button id="di-close">Return to sample</button></div><p class="di-summary">${count}</p>`;
    const select = `<label for="di-scenario">Stage a change</label><select id="di-scenario">${choices(
      s,
    )
      .map((k) => `<option value="${k}" ${scenario === k ? "selected" : ""}>${names[k]}</option>`)
      .join("")}</select>
   <button id="di-apply">Apply change</button>`;
    return `<div class="di-toolbar">${applied ? `<b>Applied · ${names[scenario]}</b><button id="di-stage">Stage another change</button>` : select}
   ${scenario === "late" ? "<span>08:45–08:55 UTC</span>" : ""}<div class="di-files"><button id="di-export" class="text">Export JSON</button><button id="di-load" class="text">Open file</button><input type="file" id="di-file" hidden accept=".json,application/json" aria-label="Open a comparison"></div></div>
   <div class="di-line di-summary"><span><b>${applied ? "Applied" : "Preview"}</b> · ${count}</span><span>Snapshot v${report.version}</span></div>`;
  }
  function review(s: State, row: Comparison) {
    const id = row.goal.id;
    const current = s.goals.find((r) => r.goal.id === id)!;
    const pk = current.head.ref.key.pk;
    const pending = pk !== row.decision;
    const booking = current.booking;
    const canBook = current.head.intent === "reserve" && booking.decision !== pk;
    const status = current.review ? "Review required" : booking.pool ? "Assigned" : "Unassigned";
    const controls = `${canBook ? `<button id="di-approve">Approve ${number(pk)} · ${outcome(current.head.answer)}</button>` : ""}
    ${pending ? `<button id="di-old" class="outline">Try old ${number(row.decision)}</button>` : ""}
    ${lastReceipt?.id === id ? `<button class="outline" id="di-retry">Retry approval</button>` : ""}`;
    return `<section class="di-record" aria-label="Stored reservation">
    <div class="di-line"><h3>Reservation ${id} · ${status}</h3><span>Revision ${booking.revision}</span></div>
    <p>${booking.pool ? `${booking.gb} GB assigned to ${esc(booking.pool)} at ${price(booking.cents)} a month.` : "No storage assigned."}
    ${current.review ? "A reviewer can inspect the receipt. The stored assignment stays in place." : !applied && canBook ? "Approval uses the current decision. Apply the change first to use the preview." : ""}</p>
    ${controls.trim() ? `<div class="di-controls">${controls}</div>` : ""}
    </section>`;
  }
  function inspection() {
    const s = host.snapshot();
    const changes = imported || applied ? [] : scenarios[scenario]();
    const report = imported ?? applied ?? inspect(s, changes);
    shown = report;
    const row = report.rows.find((r) => r.goal.id === selected) ?? report.rows[0];
    if (!row) return toolbar(s, report) + "<p>No reservations in this comparison.</p>";
    selected = row.goal.id;
    const label = applied && !imported ? "Applied" : "Preview";
    return `${toolbar(s, report)}
    <div class="di-layout"><div class="di-left">
    <div class="di-card">${list(report, selected, applied && !imported ? "Before" : "Current", label)}
    ${imported ? "" : review(s, row)}</div>
    ${imported ? "" : history(host, s, changes)}</div>
    ${imported ? `<div class="di-card">${bar(row, "File")}<div class="di-pad"><h3>Stored reservation</h3>${saved(row)}<p>Source evidence and receipts are held by the exporting application.</p></div></div>` : detail(host, s, row, changes, !!applied, original)}</div>`;
  }
  function render(focus?: string) {
    const body = plans ? lab.render() : questions ? inquiryPanel(q) : inspection();
    panel.innerHTML =
      intro(questions, !!imported && !questions, plans) +
      (message ? `<div class="di-message">${esc(message)}</div>` : "") +
      body;
    announce.textContent =
      message ||
      (plans
        ? "Index alternatives"
        : questions
          ? "Budgeted inquiry"
          : imported
            ? "Read-only comparison"
            : "Affected decisions");
    if (plans && !message)
      announce.textContent = document.getElementById("di-preferred")!.textContent;
    if (focus)
      (
        document.getElementById(focus) ??
        document.getElementById(
          plans ? "di-reads" : questions ? "di-restart" : "di-row-" + selected,
        )
      )?.focus({ preventScroll: true });
  }
  function stage() {
    applied = null;
    original = false;
    scenario = choices(host.read())[0]!;
  }
  function approval(action: string) {
    const row = shown.rows.find((r) => r.goal.id === selected)!;
    const pk =
      action === "di-old"
        ? row.decision!
        : action === "di-retry"
          ? lastReceipt!.pk
          : host.current(selected).ref.key.pk;
    const request = action === "di-retry" ? lastReceipt!.request : "studio/" + pk;
    const result = host.approve(reference("studio", selected, pk), request);
    const status = result.status;
    if (status === "applied") {
      lastReceipt = { id: selected, pk, request };
      stage();
    }
    message = result.receipt
      ? `${number(pk)} ${status}. Revision ${result.receipt.after.revision} assigned ${result.receipt.after.pool}. ${status === "replayed" ? "Retry made no additional write." : "The next change is a preview."}`
      : `${number(pk)} ${status}. The reservation did not change.`;
  }

  async function respond(e: Event) {
    const t = (e.target as Element).closest<
      HTMLButtonElement | HTMLInputElement | HTMLSelectElement
    >("button,input,select");
    if (!t || (t.tagName === "BUTTON") !== (e.type === "click")) return;
    if (!imported && !questions && ["di-size", "di-budget", "di-outage"].includes(t.id)) {
      const value = (id: string) => (document.getElementById(id) as HTMLSelectElement).value;
      const row = shown.rows.find((r) => r.goal.id === selected)!;
      document.getElementById("di-variant")!.innerHTML = simulation(
        host.snapshot(),
        row,
        applied ? [] : scenarios[scenario](),
        Number(value("di-size")),
        Number(value("di-budget")),
        value("di-outage"),
      );
      return;
    }
    let focus = t.id;
    message = "";
    const ticket = ++fileVersion;
    if (t.id === "di-inquiry" || t.id === "di-impact" || t.id === "di-plans") {
      questions = t.id === "di-inquiry";
      plans = t.id === "di-plans";
    } else if (plans) {
      switch (t.id) {
        case "di-reads":
          lab.reads = Number(t.value);
          break;
        case "di-extra":
          lab.extra = Number(t.value);
          break;
        case "di-restore-plan":
          lab = new PlanLab();
          break;
        case "di-open-plan":
          document.getElementById("di-plan-file")!.click();
          return;
        case "di-plan-file": {
          const file = (t as HTMLInputElement).files?.[0];
          if (!file) return;
          try {
            if (file.size > 32768) throw Error();
            const contents = await file.text();
            if (fileVersion !== ticket) return;
            lab.open(contents);
          } catch {
            if (fileVersion !== ticket) return;
            message =
              "Cannot open the measurement. Choose a complete index lab JSON file up to 32 KiB.";
          }
          focus = "di-open-plan";
          break;
        }
        default:
          return;
      }
    } else if (questions) {
      switch (t.id) {
        case "di-objective":
          q = inquiry(t.value === "cheapest" ? "cheapest" : "resilient");
          break;
        case "di-restart":
          q = inquiry(q.spec.objective);
          break;
        case "di-run":
        case "di-ask":
          q = runQuestions(q, t.id === "di-ask" ? 1 : 8);
          break;
        case "di-tick":
          q = advanceInquiry(q, { kind: "tick" }, expiry);
          break;
        case "di-fund":
          q = advanceInquiry(q, { kind: "fund", amount: q.plan.extra! }, q.at);
          focus = "di-run";
          break;
        default:
          return;
      }
      if (!q.plan.next) focus = q.plan.extra ? "di-fund" : q.at < expiry ? "di-tick" : "di-restart";
      message = q.plan.answer
        ? `Answer · ${q.plan.answer}. Spent ${q.spent} credits.`
        : q.plan.next
          ? "Next question · " + q.plan.next + "."
          : "The answer is unresolved.";
    } else if (t.dataset.id !== undefined) {
      selected = Number(t.dataset.id);
      original = false;
    } else if (imported) {
      if (t.id !== "di-close") return;
      imported = null;
      selected = 0;
      focus = "di-load";
    } else
      switch (t.id) {
        case "di-original":
        case "di-trial":
          original = t.id === "di-original";
          break;
        case "di-scenario":
          scenario = t.value as Scenario;
          original = false;
          break;
        case "di-stage":
          stage();
          focus = "di-scenario";
          break;
        case "di-apply":
          host.apply(scenarios[scenario](), shown.version);
          applied = shown;
          original = false;
          message = "Change applied locally. Existing assignments are preserved.";
          focus = "di-stage";
          break;
        case "di-approve":
        case "di-old":
        case "di-retry":
          approval(t.id);
          break;
        case "di-export":
          download(shown);
          announce.textContent = "Comparison exported.";
          return;
        case "di-load":
          document.getElementById("di-file")!.click();
          return;
        case "di-file": {
          const file = (t as HTMLInputElement).files?.[0];
          if (!file) return;
          try {
            if (file.size > 262144) throw Error("Limit");
            const contents = await file.text();
            if (fileVersion !== ticket) return;
            imported = parseInspection(contents);
            selected = imported.rows[0]?.goal.id ?? 0;
            focus = "di-close";
          } catch {
            if (fileVersion !== ticket) return;
            message = "Cannot open this file. Choose a Fjell Decisions comparison up to 256 KiB.";
            focus = "di-load";
          }
          break;
        }
        default:
          return;
      }
    render(focus);
  }
  function handle(e: Event) {
    void respond(e).catch(() => {
      message = "The operation could not be completed. Reset to restart the sample.";
      render();
    });
  }
  panel.addEventListener("click", handle);
  panel.addEventListener("change", handle);
  return { reset, show: () => render() };
}
