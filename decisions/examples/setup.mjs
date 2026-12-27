import { LocalDecisions } from "@fjell/decisions";
export const goal = (id, gb = 64, ceilingCents = 1000) => ({ id, gb, ceilingCents, region: "EU" });
export const offer = (id, gb, cents, region = "EU") => ({ id, gb, cents, region });
export const block = { kind: "hold", pool: "HEL", id: 0, from: 0, until: null };
export const seed = {
  goals: [goal(0), goal(1, 64, 800), goal(2, 128)],
  offers: [
    offer("HEL", 96, 700),
    offer("FRA", 128, 900),
    offer("DUB", 256, 1200),
    offer("IAD", 300, 400, "US"),
  ],
  complete: true,
  validUntil: Date.UTC(2030, 0, 1, 10),
};
export const open = () => new LocalDecisions("lab/eu", seed, () => Date.UTC(2030, 0, 1, 9));
