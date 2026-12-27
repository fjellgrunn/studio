import {
  LocalDecisions,
  beginInquiry,
  advanceInquiry,
  type Change,
  type Inquiry,
  type Objective,
  type Seed,
} from "../decisions/src/index";

export const start = Date.UTC(2030, 0, 1, 9);
const hour = 3600000;
const until = start + hour;
export const seed: Seed = {
  complete: true,
  validUntil: until,
  offers: [
    { id: "HEL", region: "EU", cents: 700, gb: 96 },
    { id: "FRA", region: "EU", cents: 900, gb: 128 },
    { id: "DUB", region: "EU", cents: 1200, gb: 256 },
    { id: "IAD", region: "US", cents: 300, gb: 300 },
  ],
  goals: [
    { id: 0, region: "EU", gb: 64, ceilingCents: 1000 },
    { id: 1, region: "EU", gb: 64, ceilingCents: 800 },
    { id: 2, region: "EU", gb: 128, ceilingCents: 1000 },
    { id: 3, region: "EU", gb: 32, ceilingCents: 1000 },
  ],
};
export const scenarios = {
  block: (): Change[] => [{ kind: "hold", pool: "HEL", id: 0, from: start, until: null }],
  late: (): Change[] => [
    { kind: "hold", pool: "HEL", id: 0, from: start - 900000, until: start - 300000 },
  ],
  release: (): Change[] => [{ kind: "release", pool: "HEL", id: 0 }],
  cheaper: (): Change[] => [
    { kind: "offer", offer: { id: "AMS", region: "EU", cents: 600, gb: 64 } },
  ],
  abroad: (): Change[] => [
    { kind: "offer", offer: { id: "IAD", region: "US", cents: 200, gb: 300 } },
  ],
  gap: (): Change[] => [{ kind: "coverage", complete: false, validUntil: until }],
  complete: (): Change[] => [{ kind: "coverage", complete: true, validUntil: until }],
  deny: (): Change[] => [{ kind: "grant", enabled: false }],
  allow: (): Change[] => [{ kind: "grant", enabled: true }],
};
export function session() {
  let now = start - 600000;
  const host = new LocalDecisions("studio", seed, () => now);
  if (host.approve(host.current(3).ref, "initial-3").status !== "applied") throw Error("Fixture");
  host.remember({
    id: "eligibility",
    text: "Helsinki qualifies for request 0.",
    sources: [host.current(0).ref],
    parents: [],
  });
  host.remember({
    id: "estimate",
    text: "Use the Helsinki price for the estimate.",
    sources: [],
    parents: ["eligibility"],
  });
  host.remember({
    id: "large",
    text: "Frankfurt qualifies for request 2.",
    sources: [host.current(2).ref],
    parents: [],
  });
  now = start;
  return host;
}
export function inquiry(objective: Objective = "resilient") {
  return beginInquiry(
    "studio",
    {
      id: "pools",
      objective,
      region: "EU",
      gb: 64,
      ceilingCents: 1200,
      credits: 3,
      catalogue: [
        { id: "AMS", cents: 600, cost: 3 },
        { id: "HEL", cents: 700, cost: 1 },
        { id: "FRA", cents: 900, cost: 1 },
        { id: "DUB", cents: 1200, cost: 1 },
      ].map((o) => ({ ...o, owner: o.id + "/ops", gb: 128, region: "EU" })),
    },
    start,
  );
}
export const expiry = start + 300000;
/** Deterministic owner fixtures. The planner receives only the answer it paid for. */
export function runQuestions(s: Inquiry, limit = 8) {
  for (let i = 0; i < limit && s.plan.next !== null; i++) {
    const pending = advanceInquiry(s, { kind: "ask" }, s.at);
    const ticket = pending.pending!;
    const first = ticket.pool === "HEL" && s.at < expiry;
    const open = ticket.pool === "HEL" ? first : ticket.pool !== "AMS";
    const revision =
      (s.reports.find((r) => r.ticket.pool === ticket.pool)?.claim.revision ?? 0) + 1;
    s = advanceInquiry(
      pending,
      {
        kind: "reply",
        ticket,
        claim: { open, revision, from: s.at, until: first ? expiry : until },
      },
      s.at,
    );
  }
  return s;
}
