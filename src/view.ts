/** Presentation primitives. All input comes from bundled fixtures and local execution. */
import { Journey, digest, type World } from "./engine";
import harbor from "../assets/harbor.svg";
import summit from "../assets/summit.svg";
export const by = (id: string) => document.getElementById(id)!;
export const esc = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const pretty = (s: unknown) =>
  typeof s === "string" ? s : JSON.stringify(s, null, 2);
export const code = (s: unknown, label = "Output") =>
  `<pre tabindex="0" aria-label="${esc(label)}"><code>${esc(pretty(s))}</code></pre>`;
export const money = (cents: unknown) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
    .format(Number(cents) / 100)
    .replace("-", "−");
export const choices = (id: string, labels: string[], active: number) =>
  labels
    .map(
      (label, i) =>
        `<button id="${id}-${i}" data-choice="${id}" data-i="${i}" aria-pressed="${active === i}">${esc(label)}</button>`,
    )
    .join("");
export const tabs = (name: string, content: string) =>
  `<div class="tabs" role="group" aria-label="${esc(name)}">${content}</div>`;
export const pill = (ok: boolean, label: string) =>
  `<span class="pill${ok ? "" : " bad"}"><span aria-hidden="true">${ok ? "✓" : "×"}</span> ${esc(label)}<span class="sr"> ${ok ? "passed" : "failed"}</span></span>`;
export const buttons = (labels: string[], active: number, kind: string) =>
  `<div class="selector" role="group" aria-label="${esc(kind)}">${choices("mode", labels, active)}</div>`;

const texts = [
  [
    "Sample application · Fjell Cup",
    "Join historical records",
    "Each appearance refers to a registration at kickoff. Select Transfer to add a new registration, then compare the result of joining on the original key or the current club.",
  ],
  [
    "Transfer · 1 July 2026",
    "Keep the original key",
    "A transfer adds a new registration. The appearance still refers to the registration at kickoff, so the historical join returns the same score.",
  ],
  [
    "Fault · Wrong join",
    "Join on the wrong key",
    "This query credits each goal to the player’s current club. The exact same 28 records now give Summit the win. Inspect the SQL join below.",
  ],
  [
    "Fault · Swapped goals",
    "Check individual rows",
    "Swapping two goal references leaves the totals unchanged. The scorer check detects the incorrect assignments.",
  ],
] as const;
const points: Record<number, [number, number][]> = {
  2: [
    [14, 50],
    [35, 50],
  ],
  3: [
    [34, 26],
    [13, 50],
    [34, 74],
  ],
  4: [
    [14, 26],
    [35, 26],
    [14, 74],
    [35, 74],
  ],
};
const jersey = `<svg viewBox="0 0 52 48" aria-hidden="true"><path d="M18 3Q26 12 34 3L42 5 50 15 43 22 39 19V44Q26 47 13 44V19L9 22 2 15 10 5Z" stroke-width="1.5" stroke-linejoin="round" fill="currentColor" stroke="#fff5d8"/><path d="M10 6 14 17M42 6 38 17M14 40H38" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.5"/></svg>`;
const field = `<svg class="chalk" viewBox="0 0 600 286" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="#effdd6" stroke-width="1.5"><rect x="2" y="2" width="596" height="282"/><path d="M300 2V284M2 65H90V221H2M598 65H510V221H598M2 105H34V181H2M598 105H566V181H598M90 108Q126 143 90 178M510 108Q474 143 510 178M2 17A15 15 0 0 0 17 2M583 2A15 15 0 0 0 598 17M2 269A15 15 0 0 1 17 284M583 284A15 15 0 0 1 598 269"/><circle cx="300" cy="143" r="47"/></g><g fill="#fff"><circle cx="300" cy="143" r="3"/><circle cx="63" cy="143" r="2.3"/><circle cx="537" cy="143" r="2.3"/></g></svg>`;
export function scoreboard(j: Journey, id: number) {
  const { sheet, scores, result } = digest(j.source, j.mode);
  const [tag, headline, para] = texts[j.mode]!;
  const picker = buttons(
    ["Kickoff", "Transfer", "Today’s club", "Swap goals"],
    j.mode,
    "Match scenario",
  );
  const proof = j.proof;
  const story = `<div class="eyebrow">${tag}</div><h1 id="question">${headline}</h1>
 <p class="lead">${para}</p>${picker}
 <div class="checks"><strong>Match checks</strong>${result.checks.map((t) => pill(t.ok, t.name)).join("")}</div>
 <p class="note">${proof.unchanged} of ${j.rows.length} records match the ${j.mode === 0 ? "kickoff" : "post-transfer"} snapshot. <button id="see-proof" class="link">See evidence ↓</button></p>`;
  const players = ["harbor", "summit"]
    .map((team, t) => {
      const side = sheet.filter((p) => p.team === team);
      return side
        .map(({ name, shirt, goals, id: key }, i) => {
          const [x, y] = points[side.length]![i]!;
          return `<button data-pick="${key}" id="pick-${key}" class="player ${team}" style="left:${t ? 100 - x : x}%;top:${y}%" aria-pressed="${id === key}"><span class="shirt">${jersey}<b>${shirt}</b>${goals ? '<i aria-hidden="true">★</i>' : ""}</span><span class="name">${esc(name.split(" ")[0])}</span><span class="sr"> ${esc(name.split(" ")[1])}, ${team}, goals ${goals}</span></button>`;
        })
        .join("");
    })
    .join("");
  const chosen = sheet.find((p) => p.id === id)!;
  const panel = `<div class="board"><div class="boardbar"><span>Match m42</span><span>Full time</span></div>
 <div class="score"><div><img alt="" src="${esc(harbor)}">Harbor FC</div><strong id="score">${scores[0]} <span>–</span> ${scores[1]}</strong><div>Summit FC<img alt="" src="${esc(summit)}"></div></div>
 <div class="field" role="group" aria-label="Select a player">${field}${players}</div>
 <div class="legend"><span><b>★</b> Goal</span><button id="inspect-item">Inspect ${esc(chosen.name)} ↓</button></div></div>`;
  return {
    story,
    panel,
    announcement: `Harbor ${scores[0]}, Summit ${scores[1]}. ${result.checks.filter((t) => !t.ok).length} failed checks. ${chosen.name} selected.`,
  };
}
export function statement(j: Journey, id: number) {
  const { mode, asKnown } = j;
  const rows = j.rows.filter((r) => r.key.kt === "entry");
  const balance = money(j.source.balance());
  const result = j.contract();
  const description =
    mode === 0
      ? asKnown === 0
        ? "Select an entry to inspect its key, SQLite row and API response. Keep Effective on at Nov 4 and change Known by to Nov 5 to include a correction."
        : "The Nov 5 correction changes entry 0 from −$12.50 to −$11.50. The total increases by $1.00. Set Known by to Nov 4 to reproduce the earlier query."
      : mode === 1
        ? "Entry 0 changes to −$9.00 on Nov 8. This value was recorded on Nov 4. Its effective date determines when it contributes to the total."
        : asKnown < 2
          ? "Entry 0 remains active in this snapshot. Set Known by to Nov 7 to include the cancellation recorded on Nov 6."
          : "The cancellation recorded on Nov 6 takes effect on Nov 10. Only entry 1 contributes to the total. Move either date back to compare the result.";
  const story = `<div class="eyebrow">SQLite · Account entries</div><h1 id="question">Query a record by date</h1><p class="lead">${description}</p>
 <div class="date"><strong>Effective on</strong>${tabs("Effective date", choices("mode", ["Nov 4", "Nov 8", "Nov 10"], mode))}</div>
 <div class="date"><strong>Known by</strong>${tabs("Knowledge date", choices("known", ["Nov 4", "Nov 5", "Nov 7"], asKnown))}</div>
 <div class="checks"><strong>Nov 4 checks</strong>${result.checks.map((t) => pill(t.ok, t.name)).join("")}</div>
 <p class="note">The checks compare this result with the original Nov 4 statement. <button id="see-proof" class="link">See evidence ↓</button></p>`;
  const panel = `<div class="board account"><div class="boardbar"><span>acct-7 · Travel</span><span>USD</span></div><span class="sub">Statement total</span><strong id="score">${balance}</strong><div class="slip"><div class="boardbar"><span>Nov ${[4, 8, 10][mode]}</span><span>${rows.length} ${rows.length === 1 ? "entry" : "entries"}</span></div>
 ${rows.map((r) => `<button data-pick="${r.key.pk}" id="pick-${r.key.pk}" aria-pressed="${id === r.key.pk}"><span><strong>${esc(j.lookup(r.refs!.merchant!.key).name)}</strong><small>Entry ${r.key.pk} · ${esc(r.category)}</small></span><b>${money(r.amountMinor)}</b></button>`).join("")}
 ${rows.length < 2 ? "<p>Entry 0 is inactive on this date.</p>" : ""}</div>
 <div class="legend"><span>Statement 2026-11</span><button id="inspect-item">Inspect entry ${id} ↓</button></div></div>`;
  return {
    story,
    panel,
    announcement: `Statement total ${balance}. Entry ${id} selected.`,
  };
}
export const scenes: Record<World, typeof scoreboard> = {
  cup: scoreboard,
  ledger: statement,
};
