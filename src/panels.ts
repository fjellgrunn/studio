import { data, dates, digest, Journey, edits } from "./engine";
import { choices, tabs, code, pretty, pill, esc, money } from "./view";
import { PlannerError } from "@fjell/graph-planner";
export const panels = [
  "Record",
  "Move data",
  "Graph query",
  "Offline edits",
  "Evidence",
];
export const shapes = ["Item", "SQL", "Document", "REST", "GraphQL", "Cache"];
const panel = (label: string, left: string, right: string, action = "") =>
  `<div class="split"><div class="explanation">${left}</div><div class="output"><div class="outlabel"><strong>${esc(label)}</strong>${action}</div>${right}</div></div>`;
const download = `<button id="download" class="outline">Save Doctor project ↓</button>`;
function lineage(j: Journey, id: number) {
  const row = j.selected(id);
  return `<ol class="path" aria-label="Identity and relationships">${j
    .lineage(row)
    .map(
      ({ key, via }) =>
        `<li class="${via.toLowerCase()}"><small>${via === "Item" ? "Selected CItem" : via}</small><strong>${esc(key.kt)} <span>${esc(JSON.stringify(key.pk))}</span></strong></li>`,
    )
    .join("")}</ol>`;
}
export function records(j: Journey, id: number, shape: number) {
  const row = j.selected(id),
    s = j.shapes(row);
  const title = shapes[shape]!;
  const isCup = j.world === "cup";
  const owner = isCup ? "match" : "statement and account";
  const ref = isCup ? "registration" : "merchant";
  const identity = `<p class="token">${esc(s.identity)}</p>`;
  const key = [
    "demo/reader",
    j.d.name,
    j.d.version,
    s.identity,
    s.projection.view,
    j.mode,
    j.asKnown,
    j.source.read().revision,
  ];
  const memo = new Map([[JSON.stringify(key), structuredClone(s.projection)]]);
  const example = [
    [
      `Where does ${row.key.kt} ${row.key.pk} belong?`,
      `A primary Item (PItem) stands alone. A contained Item (CItem) needs its ${owner} to identify it. The ${ref} is a separate reference. The first location is always the closest parent.`,
      s.item,
    ],
    [
      s.table,
      `SQLite stores this record in typed columns. The primary key combines pk with every owner column. The r0 columns hold the complete ${ref} key. Try changing the ${isCup ? "player" : "entry"} above.`,
      s.sql,
    ],
    [
      "One branch of the document",
      `Containers become a tree. We packed the full snapshot and selected just the path to this Item. Its ${ref} remains a key so the referenced data can have its own lifecycle.`,
      s.doc,
    ],
    [
      "A narrower HTTP response",
      `Schema defines this GET route in OpenAPI. The identity token is encoded as base64url. Here we compute the response locally. The service must check the caller’s access before returning a view.`,
      s.rest + "\n\n" + pretty(s.projection),
    ],
    [
      "A local GraphQL query",
      `GraphQL.js executes this operation against Schema’s generated types and the rows read back from SQLite. The resolver looks up a complete key. To explore references and budgets, open Graph query.`,
      s.query + "\n\n" + pretty(s.graphql),
    ],
    [
      "A view in the browser",
      `A local Map holds this authorized field selection. The cache key includes scope, domain, version, identity, view, scenario, clock and revision. A view can be evicted and refetched. Replacing the complete Item with it would lose data.`,
      {
        partition: key,
        view: memo.get(JSON.stringify(key)),
        fullReplacementRejected: j.rejectsPartial(row),
      },
    ],
  ] as const;
  const [heading, body, value] = example[shape]!;
  return (
    lineage(j, id) +
    panel(
      title + " · " + row.key.kt + " " + row.key.pk,
      `${tabs("Representation", choices("shape", shapes, shape))}<h3>${esc(heading)}</h3><p>${esc(body)}</p>${identity}`,
      code(value, title),
    )
  );
}
const stats = (pairs: [string, unknown][]) =>
  `<dl class="stats">${pairs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
export function move(j: Journey) {
  const n = j.transfer.create.length,
    progress = j.state,
    count = progress?.count ?? 0;
  const check = j.verify(),
    target = j.target.read();
  const remain = n - count;
  const text = check.ok
    ? "Readback verified"
    : progress
      ? "Checkpoint saved"
      : "Ready to copy";
  const status = check.ok
    ? "Every target Item matches, including its ownership and references. Business checks are independent. A faithful copy can preserve a wrong answer."
    : "Each batch checks the target revision and reads back the committed rows. Pause between batches, or roll back the isolated target. Changing scenario resets this copy.";
  const size = Math.min(j.world === "cup" ? 10 : 2, remain);
  return panel(
    "Target · revision " + target.revision,
    `<h3>SQLite → documents → SQLite</h3>
 <p>Pack ${j.rows.length} Items into ${j.doc.roots.length} root documents, then restore their typed columns in a second local database.</p>
 <label for="transfer"><strong>${count} of ${n} copied</strong></label><progress id="transfer" max="${n}" value="${count}"></progress>
 <div class="actions"><button id="step" ${!remain ? "disabled" : ""}>${remain ? "Copy " + size + " Items" : "Copy complete"}</button><button id="rollback" class="outline" ${!progress ? "disabled" : ""}>Roll back</button></div>
 <p class="note">${status}</p>`,
    `<div class="summary"><h3>${text}</h3>${stats([
      ["Missing", check.missing],
      ["Changed", check.changed],
      ["Extra", check.extra],
    ])}</div>${code({ progress, sourceRecords: j.rows.length, targetRecords: target.items.length, verification: check, doctor: j.check().ok }, "Transfer verification")}`,
  );
}
export async function query(
  j: Journey,
  limit: number,
  deny: boolean,
  each: boolean,
  budget: boolean,
) {
  const isCup = j.world === "cup";
  const label = isCup ? "players" : "merchants";
  const left = `<h3>Follow the references</h3><p>Start with the ${isCup ? "match and follow each appearance to its registration and player" : "account and follow statements to entries and merchants"}. The in-memory reader applies access rules to every step. SQL and document strategies describe the plan.</p>
 <label class="row">${isCup ? "Appearances" : "Entries"} per parent <select id="limit">${Array.from({ length: isCup ? 6 : 2 }, (_, i) => `<option ${i + 1 === limit ? "selected" : ""}>${i + 1}</option>`).join("")}</select></label>
 ${[
   ["deny", "Hide " + label, deny],
   ["each", "Page one parent at a time", each],
   ["budget", "Allow only one reader call", budget],
 ]
   .map(
     ([id, name, on]) =>
       `<label class="row">${name}<input id="${id}" type="checkbox" ${on ? "checked" : ""}></label>`,
   )
   .join("")}`;
  let q;
  try {
    q = await j.query(limit, deny, each, budget ? 1 : undefined);
  } catch (error) {
    if (!(error instanceof PlannerError && error.code === "BUDGET"))
      throw error;
    return panel(
      "Graph Planner",
      left,
      '<div class="summary"><h3>Stopped before the first read</h3><p>This query needs more than one call. Raise the budget to run the selection.</p></div>' +
        code({ code: error.code, calls: 0 }, "Budget error"),
    );
  }
  const { plan, stats: s, data: answer } = q;
  return panel(
    "Graph Planner · bounded read",
    left,
    `<div class="summary">${stats([
      ["Calls", s.calls + " / " + plan.maxCalls],
      ["Rows", s.rows + " / " + plan.maxRows],
      ["Reused", s.reused],
    ])}</div><details><summary>Inspect ${plan.steps.length} planned steps</summary>${code(plan, "Reader plan")}</details>${code(answer, "Graph response")}`,
  );
}
export function offline(j: Journey, stage: number) {
  const r = edits(j.world);
  const field = r.field,
    cup = j.world === "cup",
    format = (v: unknown) => (cup ? "#" + v : money(v));
  const a = format(r.requestA.changes[field]),
    b = format(r.requestB.changes[field]);
  const messages = [
    `Both devices start with ${format(r.copy.view.fields[field])}. Device A proposes ${a}. Device B independently proposes ${b}.`,
    `Device A applied ${a}. The previous ${r.copy.view.view} view is stale. Device B still holds the original revision.`,
    `B’s stale edit conflicts on ${field}. The authority keeps ${a}. Replay A with its original request ID.`,
    `A received the original receipt. No new write occurred. Review B’s ${b} against the latest revision, then explicitly choose whether to apply it.`,
    `A fresh edit applied ${b} after review. Both original receipts remain in the journal.`,
  ];
  const action = [
    "Send A",
    "Send stale B",
    "Retry A",
    "Approve B on fresh data",
  ][stage];
  const step = [undefined, r.a, r.b, r.retry, r.resolved][stage];
  const current = step?.next ?? r.initial;
  const payload = step
    ? {
        replayed: step.replayed,
        receipt: step.outcome,
        journalSize: current.receipts.length,
      }
    : r.copy;
  return panel(
    step ? "Server receipt" : "Device checkout",
    `<h3>Two devices, one ${cup ? "shirt" : "amount"}</h3><p>Replay the original ${cup ? "Harbor registration for Mina" : "book purchase"} in an independent sandbox.</p><p>${messages[stage]}</p><div class="actions">${action ? `<button id="next">${action}</button>` : ""}<button class="outline" id="restart">Start over</button></div>`,
    `<div class="summary">${stats([
      ["Revision", current.revision],
      [cup ? "Shirt" : "Amount", format(current.record[field])],
      ["Receipts", current.receipts.length],
    ])}</div>${code(payload, "Sync response")}`,
  );
}
export function evidence(j: Journey) {
  const cup = j.world === "cup" ? digest(j.source, j.mode) : null;
  const report = j.check();
  const tests = cup ? cup.result : j.contract();
  const label = cup ? "Query results" : "Compared with Nov 4";
  const details = cup
    ? cup.sql
    : pretty({
        effective: dates.effective[j.mode],
        knownAt: dates.known[j.asKnown],
        statementMinor: j.source.balance(),
      });
  const problems = report.findings.map((f) => f.code).join(" · ");
  const change = cup
    ? "The match query runs against local SQLite. Compare Transfer and Today’s club to see precisely which join changes the answer."
    : "This contract freezes the original statement. A different effective date or a legitimate correction can fail those expectations. Choose the correct reporting cutoff before accepting the change.";
  return panel(
    cup ? "SQL used for the scoreboard" : "Clocks in UTC",
    `<h3>${label}</h3><p>${change}</p><div class="checks">${tests.checks.map((t) => pill(t.ok, t.name)).join("")}</div>
 <p><strong>Doctor · ${report.ok ? "All checks passed" : esc(problems)}</strong></p><div class="actions">${download}<a href="https://github.com/fjellgrunn/doctor">CLI guide</a></div><p class="note">The file contains the synthetic records, business contract, current answers, target and default graph plan. Graph controls only affect the query panel.</p>`,
    code(details, "Evidence") +
      `<details><summary>Expected and observed answers</summary>${code({ expected: data[j.world].contract.checks, observed: j.report().answers }, "Answers")}</details><details><summary>Doctor report</summary>${code(report, "Doctor diagnostics")}</details>`,
  );
}
