import { startSQL, Journey, type World } from "./engine";
import { by, esc, choices, code, scenes } from "./view";
import { panels, records, move, query, offline, evidence } from "./panels";
import { mountInspector } from "./inspector";
import examples from "../assets/listings.json";

const names = ["TypeScript", "Rust", "Python"];
const languages = ["typescript", "rust", "python"] as const;
const packages = [
  "schema",
  "contracts",
  "bridge",
  "graph-planner",
  "sync",
  "time",
] as const;
const labels = [
  "Schema",
  "Contracts",
  "Bridge",
  "Graph Planner",
  "Sync",
  "Time",
];
const commands = [
  "npm ci && npm test && npm run example",
  "cargo test --locked && cargo run --locked --example demo",
  'python -m pip install -e ".[dev]" && python examples/demo.py',
];
const url = new URL(location.href);
const storageKey = "fjell.codeLanguage";
function language() {
  let value = url.searchParams.get("language");
  if (!languages.some((l) => l === value)) {
    try {
      value = localStorage.getItem(storageKey);
    } catch {
      /* Private file or denied storage. */
    }
  }
  return Math.max(
    0,
    languages.findIndex((l) => value === l),
  );
}
function preferences(lang: number, world: World | "decisions") {
  const value = languages[lang]!;
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    /* Retain only in memory. */
  }
  if (location.protocol.startsWith("http")) {
    url.searchParams.set("language", value);
    url.searchParams.set("journey", world);
    history.replaceState(null, "", url);
  }
}
function download(j: Journey) {
  const link = document.createElement("a");
  link.download = "fjell-" + j.world + "-project.json";
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(j.report(), null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
function bootError(e: unknown) {
  console.error(e);
  const msg = by("progress");
  msg.hidden = false;
  msg.textContent =
    "Studio could not run this operation. Reload to start a clean local session.";
  msg.scrollIntoView({ block: "nearest" });
}
async function run() {
  const SQL = await startSQL();
  let world: World =
    url.searchParams.get("journey") === "cup" ? "cup" : "ledger";
  let lang = language(),
    demo = world === "cup" ? 0 : 5;
  let current = 0,
    mode = 0,
    known = 0,
    tab = 0,
    shape = 0,
    stage = 0;
  let limit = world === "cup" ? 6 : 2,
    deny = false,
    each = false,
    budget = false;
  let j = new Journey(SQL, world);
  let rendering = false;
  let copyAttempt = 0;
  function sample() {
    return examples[packages[demo]!][languages[lang]!];
  }
  function sources() {
    const record = sample();
    const base = "https://github.com/fjellgrunn/" + record.repo;
    const exact = base + "/blob/" + record.head + "/" + record.path;
    by("languages").innerHTML = choices("language", names, lang);
    by("source").innerHTML = `<div class="split"><div class="explanation">
 <label class="selectLabel" for="demo">Choose a component</label><select id="demo">${labels.map((name, i) => `<option value="${i}" ${demo === i ? "selected" : ""}>${name}</option>`).join("")}</select>
 <p>Open the <a href="${base}/tree/${record.head}">${names[lang]} project</a> at revision ${record.head.slice(0, 7)}. From its root, with ${["Node 22.14+ and npm", "Rust 1.89+ and Cargo", "Python 3.11+ in a virtual environment"][lang]}, run</p>
 <p class="token">${esc(commands[lang])}</p>
 <p class="note">These are the component examples. ${lang === 0 ? "The Node example uses the compiled TypeScript library. " : ""}The lab above always runs the TypeScript implementation in this tab. Changing the listing preserves your experiment.</p>
 <a href="${base}/blob/${record.head}/docs/playbooks.md">Read the playbook</a>
 </div><div class="output"><div class="outlabel"><a href="${exact}">${esc(record.repo + "/" + record.path)}</a><button class="outline" id="copy">Copy</button></div>${code(record.source, "Native example")}</div></div>`;
  }
  function rebuild() {
    const next = new Journey(SQL, world, mode, known);
    j.close();
    j = next;
    current = Number(j.selected(current).key.pk);
    stage = 0;
  }
  function reset() {
    current = mode = known = tab = shape = stage = 0;
    demo = world === "cup" ? 0 : 5;
    deny = each = budget = false;
    limit = world === "cup" ? 6 : 2;
    rebuild();
  }
  function open(index: number) {
    tab = index;
    demo = [0, 2, 3, 4, world === "cup" ? 1 : 5][index]!;
  }
  async function render() {
    const { story, panel, announcement } = scenes[world](j, current);
    by("cup").setAttribute("aria-pressed", String(world === "cup"));
    by("ledger").setAttribute("aria-pressed", String(world === "ledger"));
    by("story").innerHTML = story;
    by("pitch").innerHTML = panel;
    by("tabs").innerHTML = choices("tab", panels, tab);
    by("detail").innerHTML =
      tab === 0
        ? records(j, current, shape)
        : tab === 1
          ? move(j)
          : tab === 2
            ? await query(j, limit, deny, each, budget)
            : tab === 3
              ? offline(j, stage)
              : evidence(j);
    by("announce").textContent =
      announcement +
      " " +
      panels[tab] +
      ". " +
      (tab === 1
        ? (by("detail").querySelector("label")?.textContent ?? "")
        : tab === 3
          ? (by("detail").querySelectorAll("p")[1]?.textContent ?? "")
          : "");
    sources();
  }
  const inspector = mountInspector(by("decisions-panel"), by("announce"));
  const title = document.title;
  let inspecting = false;
  function toggleInspector(show: boolean) {
    inspecting = show;
    by("app").hidden = show;
    by("session-info").hidden = show;
    by("decision-info").hidden = !show;
    by("decisions-panel").hidden = !show;
    by("decisions").setAttribute("aria-pressed", String(show));
    by("ledger").setAttribute(
      "aria-pressed",
      String(!show && world === "ledger"),
    );
    by("cup").setAttribute("aria-pressed", String(!show && world === "cup"));
    const skip = document.querySelector<HTMLAnchorElement>(".skip")!;
    skip.href = show ? "#di-title" : "#experiments";
    skip.textContent = show ? "Skip to decisions" : "Skip to experiments";
    document.title = show ? "Fjell Studio · Decisions" : title;
    if (show) inspector.show();
  }
  async function event(e: Event) {
    const t = (e.target as HTMLElement).closest<HTMLElement>(
      "button,select,input",
    );
    if (!t || rendering || (t.tagName === "BUTTON") !== (e.type === "click"))
      return;
    if (t.closest("#decisions-panel")) return;
    const data = t.dataset;
    if (t.id === "decisions") {
      toggleInspector(true);
      preferences(lang, "decisions");
      return;
    }
    if (inspecting && t.id === "reset") {
      inspector.reset();
      return;
    }
    if (inspecting && data.world) {
      toggleInspector(false);
      preferences(lang, world);
    }
    let focus = t.id,
      scroll = false,
      renderAll = true;
    const index = Number(data.i);
    rendering = true;
    try {
      if (data.choice) {
        switch (data.choice) {
          case "mode":
            if (index === mode) return;
            mode = index;
            rebuild();
            break;
          case "known":
            if (index === known) return;
            known = index;
            rebuild();
            break;
          case "tab":
            open(index);
            break;
          case "shape":
            shape = index;
            break;
          case "language":
            lang = index;
            preferences(lang, world);
            renderAll = false;
            break;
        }
      } else if (data.pick !== undefined) {
        current = Number(data.pick);
        if (tab !== 0) open(0);
      } else if (data.world) {
        if (world === data.world) return;
        world = data.world === "ledger" ? "ledger" : "cup";
        preferences(lang, world);
        reset();
      } else
        switch (t.id) {
          case "reset":
            reset();
            break;
          case "see-proof":
            open(4);
            focus = "tab-4";
            scroll = true;
            break;
          case "inspect-item":
            open(0);
            focus = "tab-0";
            scroll = true;
            break;
          case "step":
            await j.step();
            if (j.state?.complete) focus = "rollback";
            break;
          case "rollback":
            await j.undo();
            focus = "step";
            break;
          case "limit":
            limit = Number((t as HTMLSelectElement).value);
            break;
          case "each":
            each = (t as HTMLInputElement).checked;
            break;
          case "deny":
            deny = (t as HTMLInputElement).checked;
            break;
          case "budget":
            budget = (t as HTMLInputElement).checked;
            break;
          case "next":
            stage++;
            if (stage === 4) focus = "restart";
            break;
          case "restart":
            stage = 0;
            focus = "next";
            break;
          case "download":
            download(j);
            by("announce").textContent = "Doctor project prepared.";
            return;
          case "credits":
            (by("notices") as HTMLDialogElement).showModal();
            return;
          case "dismiss":
            (by("notices") as HTMLDialogElement).close();
            return;
          case "demo":
            demo = Number((t as HTMLSelectElement).value);
            renderAll = false;
            break;
          case "copy": {
            // Select synchronously so keyboard copy always works, even when the
            // browser leaves the clipboard permission prompt pending.
            const range = document.createRange();
            range.selectNodeContents(by("source").querySelector("code")!);
            const selection = getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            t.textContent = "Selected";
            by("announce").textContent =
              "Example selected. Use your copy shortcut if needed.";
            const text = sample().source;
            const ticket = String(++copyAttempt);
            t.dataset.attempt = ticket;
            void (async () => {
              try {
                await navigator.clipboard.writeText(text);
                if (t.isConnected && t.dataset.attempt === ticket) {
                  t.textContent = "Copied";
                  by("announce").textContent = "Example copied.";
                }
              } catch {
                /* Keep the selected text available for manual copy. */
              }
            })();
            return;
          }
          default:
            return;
        }
      if (renderAll) await render();
      else sources();
      by(focus)?.focus({ preventScroll: true });
      if (scroll) by("experiments").scrollIntoView({ block: "start" });
    } finally {
      rendering = false;
    }
  }
  await render();
  document.addEventListener("click", (e) => void event(e).catch(bootError));
  document.addEventListener("change", (e) => void event(e).catch(bootError));
  toggleInspector(
    (url.searchParams.get("journey") ?? document.body.dataset.start) ===
      "decisions",
  );
  by("progress").hidden = true;
}
void run().catch(bootError);
