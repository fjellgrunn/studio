import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { active, check, code, integer, reference, sameRef, stamp } from "./model.js";
import type { Decision, Notice, Preview, State } from "./model.js";
import type { Inspector } from "./api.js";
import { quote } from "./evaluate.js";
import { without, preview } from "./api.js";

export interface Exposure {
  /** The authenticated host chooses one readable reservation. */
  goal: number;
  /** Explicit opt-in for each additional goal returned by impact. */
  portfolio?: readonly number[];
}
function invalid() {
  return new McpError(ErrorCode.InvalidParams, "Unknown or unavailable decision request");
}
function redact(d: Decision) {
  const { goal, observedAt, effectiveAt, rules } = d.evidence;
  return {
    id: d.ref.key.pk,
    goal,
    intent: d.intent,
    answer: d.answer,
    observedAt,
    effectiveAt,
    rules,
  };
}
function summary(s: State, id: number) {
  const r = active(s, id);
  return { current: redact(r.head), booking: r.booking, review: r.review };
}
const empty = z.strictObject({});
const byId = z.strictObject({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
const byPool = z.strictObject({ pool: z.string().regex(/^[A-Z][A-Z0-9_-]{0,23}$/) });
const terms = z.strictObject({
  gb: z.number().int().min(1).max(1000000000),
  ceilingCents: z.number().int().min(0).max(1000000000),
});
/** No operation takes an actor, scope, URL, SQL statement, or write payload. */
export function decisionServer(
  host: Pick<Inspector, "read" | "explain" | "poll">,
  exposure: Exposure,
) {
  const id = exposure.goal;
  integer(id);
  const permitted = new Set([id, ...(exposure.portfolio ?? [])]);
  check(permitted.size <= 32, "LIMIT");
  for (const goal of permitted) integer(goal);
  const uri = "fjell://decisions/reservation/" + id;
  const server = new Server(
    { name: "fjell-decisions", version: "0.1.0" },
    { capabilities: { tools: {}, resources: { subscribe: true } } },
  );
  let subscribed = false;
  const state = async () => {
    const s = await host.read();
    const row = active(s, id);
    return { s, row, at: stamp(s.asOf) };
  };
  const methods = new Map<
    string,
    {
      description: string;
      schema: z.ZodObject;
      run: (input: unknown) => Promise<Record<string, unknown>>;
    }
  >();
  function tool<S extends z.ZodObject>(
    name: string,
    description: string,
    schema: S,
    fn: (value: z.infer<S>) => Promise<object>,
  ) {
    methods.set(name, {
      description,
      schema,
      run: async (input) => {
        const args = schema.safeParse(input);
        if (!args.success) throw invalid();
        return (await fn(args.data)) as Record<string, unknown>;
      },
    });
  }
  tool("decision", "Read the named decision, stored booking and review state.", empty, async () =>
    summary((await state()).s, id),
  );
  tool(
    "explain",
    "Reconstruct the original answer and report the reason for a later withdrawal.",
    byId,
    async (input) => {
      const { s } = await state();
      const d = await host.explain(reference(s.scope, id, input.id));
      const e = d.decision.evidence;
      return {
        decision: redact(d.decision),
        replayed: d.replayed,
        withdrawal: d.withdrawal,
        revision: d.receipt?.after.revision ?? null,
        coverage: { complete: e.policy.complete, validUntil: e.policy.validUntil },
        tests: e.candidates
          .filter((c) => c.region === e.goal.region)
          .map((c) => ({ pool: c.id, verdict: c.verdict })),
      };
    },
  );
  tool(
    "check",
    "Check whether this evaluation remains current. Never authorizes an edit.",
    byId,
    async (input) => {
      const { s, row } = await state();
      const ref = reference(s.scope, id, input.id);
      return {
        id: input.id,
        current: sameRef(row.head.ref, ref),
        latest: row.head.ref.key.pk,
        status:
          row.booking.decision === input.id
            ? "applied"
            : !sameRef(row.head.ref, ref)
              ? "superseded"
              : row.head.intent,
      };
    },
  );
  tool(
    "fallback",
    "Test the loss of the winning pool. Return price thresholds for one and two choices.",
    empty,
    async () => {
      const { s, row, at } = await state();
      return quote(s, row.goal, at);
    },
  );
  tool(
    "quote",
    "Try another size and limit in cents in the same region and reservation.",
    terms,
    async (input) => {
      const { s, row, at } = await state();
      return quote(s, { ...row.goal, ...input }, at);
    },
  );
  tool("without_pool", "Try excluding one pool from this reservation.", byPool, async (input) => {
    const { s, at } = await state();
    return without(s, id, input.pool, at);
  });
  tool(
    "impact",
    "Preview a restriction across the host-authorized portfolio.",
    byPool,
    async (input) => {
      const { s, at, row } = await state();
      code(input.pool);
      check(s.offers.some((o) => o.id === input.pool && o.region === row.goal.region));
      let number = 0;
      while (s.holds.some((h) => h.pool === input.pool && h.id === number)) number++;
      const p: Preview = preview(s, at, [
        { kind: "hold", id: number, pool: input.pool, from: 0, until: null },
      ]);
      return {
        affected: p.impacts
          .filter((r) => permitted.has(r.id))
          .map(({ id, before, after, reason, action }) => ({ id, before, after, reason, action })),
        unchanged: p.unchanged.filter((i) => permitted.has(i)),
      };
    },
  );
  const manifest = [...methods].map(([name, t]) => ({
    name,
    description: t.description,
    inputSchema: z.toJSONSchema(t.schema, { target: "draft-7" }),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  }));
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: manifest }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const t = methods.get(params.name);
    if (!t) throw invalid();
    try {
      const result = await t.run(params.arguments ?? {});
      return {
        structuredContent: result,
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } catch {
      throw invalid();
    }
  });
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: [{ uri, name: "Storage reservation " + id, mimeType: "application/json" }],
  }));
  function allowed(u: string) {
    if (u !== uri) throw invalid();
  }
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    allowed(params.uri);
    try {
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(summary((await state()).s, id)),
          },
        ],
      };
    } catch {
      throw invalid();
    }
  });
  server.setRequestHandler(SubscribeRequestSchema, ({ params }) => {
    allowed(params.uri);
    subscribed = true;
    return {};
  });
  server.setRequestHandler(UnsubscribeRequestSchema, ({ params }) => {
    allowed(params.uri);
    subscribed = false;
    return {};
  });
  function concerns(e: Notice) {
    return e.kind === "review"
      ? e.goal === id
      : (e.kind === "decision" || e.kind === "receipt") && e.ref.key.loc[0].lk === id;
  }
  // The host persists the cursor. Notifications are hints. Read back the resource.
  async function flush(after: number) {
    const page = await host.poll(after, 100);
    if (subscribed && page.events.some(concerns)) await server.sendResourceUpdated({ uri });
    return { cursor: page.cursor, more: page.more };
  }
  return { server, uri, flush };
}
