import { createHash } from "node:crypto";
import {
  DecisionError,
  check,
  label,
  type State,
  type Decision,
  type Invalidation,
  type MemoryLink,
  type Notice,
  type Receipt,
  type Seed,
  type Change,
} from "./model.js";
import type { Frame } from "./frame.js";
import { advanceInquiry, type Inquiry } from "./inquiry.js";
import { reportInquiry, retirement, type ArchivedStudy, type History } from "./host.js";

const format = "fjell.decisions.scope/1" as const;

/** A private storage image. External Item encodings and display exports are unchanged. */
interface Image {
  format: typeof format;
  state: State;
  decisions: Decision[];
  withdrawals: Invalidation[];
  receipts: Receipt[];
  links: MemoryLink[];
  events: Notice[];
  inquiries: Inquiry[];
  studies: ArchivedStudy[];
  sources: { actor: string; version: number; at: number; input: Seed | Change[] }[];
}

export function initial(f: Frame): Image {
  return {
    format,
    state: f.state,
    decisions: [],
    withdrawals: [],
    receipts: [],
    links: [],
    events: [],
    inquiries: [],
    studies: [],
    sources: [],
  };
}

const checksum = (json: string) => createHash("sha256").update(json).digest("hex");
export function encode(image: Image, maxBytes: number) {
  const json = JSON.stringify(image);
  const body = '{"checksum":"' + checksum(json) + '","image":' + json + "}";
  check(Buffer.byteLength(body) <= maxBytes, "LIMIT");
  return body;
}

/** Reject partial writes, scope mix-ups and incompatible formats. The digest
 * catches damage. Backend access controls establish writer authority. */
export function decode(body: string, scope: string, maxBytes: number): Image {
  check(typeof body === "string", "CORRUPT");
  check(Buffer.byteLength(body) <= maxBytes, "LIMIT");
  try {
    const { image } = JSON.parse(body) as { image: Image };
    check(image.format === format && image.state.scope === scope, "CORRUPT");
    check(encode(image, maxBytes) === body, "CORRUPT");
    check(
      image.state.sequence === image.decisions.length &&
        image.state.cursor === image.events.length &&
        image.sources.length > 0,
      "CORRUPT",
    );
    return image;
  } catch {
    throw new DecisionError("CORRUPT");
  }
}

export function append(image: Image, f: Frame, actor: string, input: Seed | Change[] | null) {
  const d = f.delta;
  image.state = f.state;
  image.decisions.push(...d.decisions);
  image.receipts.push(...d.receipts);
  image.withdrawals.push(...d.withdrawals);
  image.events.push(...d.events);
  if (input) image.sources.push({ actor, input, version: f.state.version, at: f.now });
  for (const { id, sources, parents } of d.remembered)
    image.links.push({ id, sources, parents, recordedAt: f.now, retiredAt: null });
  for (const id of d.invalidated) {
    const link = image.links.find((m) => m.id === id);
    check(link && link.retiredAt === null, "CORRUPT");
    link.retiredAt = f.now;
  }
}

function retire(
  f: Frame,
  row: ArchivedStudy,
  reason: NonNullable<ArchivedStudy["retired"]>["reason"],
) {
  row.retired = { at: f.now, reason };
  f.notify({ kind: "study", id: row.study.id, epoch: row.study.epoch, status: "retired" });
}

function heads(image: Image) {
  const live = new Map<string, Inquiry>();
  for (const item of image.inquiries) live.set(item.spec.id, item);
  return [...live.values()].filter((item) => !item.revoked);
}
function saveInquiry(image: Image, f: Frame, next: Inquiry, prior?: Inquiry) {
  if (next.revision === prior?.revision) return;
  if (!prior) {
    check(!image.inquiries.some((i) => i.spec.id === next.spec.id), "CONFLICT");
    check(heads(image).length < 128, "LIMIT");
  }
  image.inquiries.push(next);
  reportInquiry(f, next, prior);
}

export function refresh(image: Image, f: Frame) {
  const epoch = f.state.policy.epoch;
  for (const prior of heads(image).sort((a, b) => byId(a.spec.id, b.spec.id))) {
    if (prior.epoch === epoch && (prior.nextBoundary === null || prior.nextBoundary > f.now))
      continue;
    saveInquiry(image, f, advanceInquiry(prior, { kind: "tick" }, f.now, epoch), prior);
  }
  for (const row of image.studies
    .filter((s) => !s.retired)
    .sort((a, b) => byId(a.study.id, b.study.id))) {
    const reason = retirement(f, row.study);
    if (reason) retire(f, row, reason);
  }
}
function byId(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function history(image: Image, f: Frame): History {
  return {
    inquiry(id, revision) {
      label(id);
      const all = image.inquiries;
      for (let i = all.length - 1; i >= 0; i--) {
        const row = all[i]!;
        if (row.spec.id === id && (revision === undefined || revision === row.revision)) return row;
      }
      throw new DecisionError("MISSING");
    },
    saveInquiry: (next, prior) => saveInquiry(image, f, next, prior),
    receipt: (id) => image.receipts.find((r) => r.requestId === id) ?? null,
    memoryExists: (id) => image.links.some((l) => l.id === id),
    ancestors(id) {
      const sought = new Set([id]);
      const result: MemoryLink[] = [];
      for (let i = image.links.length - 1; i >= 0; i--) {
        const link = image.links[i]!;
        if (!sought.has(link.id)) continue;
        for (const parent of link.parents) sought.add(parent);
        result.push(structuredClone(link));
      }
      return result.reverse();
    },
    original(id) {
      const decision = image.decisions[id - 1];
      if (!decision) return;
      return {
        decision,
        receipt: image.receipts.find((r) => r.ref.key.pk === id) ?? null,
        withdrawal: image.withdrawals.find((w) => w.prior === id) ?? null,
      };
    },
    events: (after, limit) => image.events.slice(after, after + limit),
    wakeAt() {
      const times = [
        f.state.nextBoundary,
        ...heads(image).map((i) => i.nextBoundary),
        ...image.studies.filter((s) => !s.retired).map((s) => s.study.validUntil),
      ].filter((at): at is number => at !== null);
      return times.length ? Math.min(...times) : null;
    },
    storeStudy(study) {
      const open = image.studies.filter((s) => !s.retired);
      check(
        !image.studies.some((s) => s.study.id === study.id && s.study.epoch >= study.epoch),
        "CONFLICT",
      );
      const prior = open.find((s) => s.study.id === study.id);
      if (prior) retire(f, prior, "superseded");
      else check(open.length < 128, "LIMIT");
      image.studies.push({ study, retired: null });
      f.notify({
        kind: "study",
        id: study.id,
        epoch: study.epoch,
        status: study.recommendation
          ? "recommended"
          : study.trace.action === "abort"
            ? "aborted"
            : "abstained",
      });
    },
    reviewStudy(id, epoch) {
      const row = image.studies.find((s) => s.study.id === id && s.study.epoch === epoch);
      check(row, "MISSING");
      return row;
    },
    withdrawStudy(id, epoch) {
      const row = image.studies.find(
        (s) => !s.retired && s.study.id === id && s.study.epoch === epoch,
      );
      check(row, "CONFLICT");
      retire(f, row, "workload");
    },
  };
}
