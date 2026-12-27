import { test } from "node:test";
import assert from "node:assert/strict";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ResourceUpdatedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { decisionServer } from "@fjell/decisions/mcp";
import { open, block, offer } from "../examples/setup.mjs";

async function session(t) {
  const db = open();
  const { server, uri, flush } = decisionServer(db, { goal: 0, portfolio: [2] });
  const client = new Client({ name: "fixture", version: "0.1.0" });
  const signals = [];
  const [a, b] = InMemoryTransport.createLinkedPair();
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, (m) =>
    signals.push(m.params.uri),
  );
  await Promise.all([client.connect(a), server.connect(b)]);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const call = async (name, input = {}) =>
    (await client.callTool({ name, arguments: input })).structuredContent;
  return { db, client, uri, signals, call, flush };
}
test("all tools are read-only, scoped and omit the raw receipt, notes and hidden portfolio", async (t) => {
  const { db, call, client, uri } = await session(t);
  const manifest = (await client.listTools()).tools;
  assert.equal(manifest.length, 7);
  assert(manifest.every((t) => t.annotations.readOnlyHint));
  const d = db.current(0);
  db.remember({ id: "secret-note", text: "internal context", parents: [], sources: [d.ref] });
  const before = db.read();
  assert.equal((await call("decision")).current.id, d.ref.key.pk);
  assert.equal((await call("explain", { id: 1 })).replayed.pool, "HEL");
  assert.equal((await call("check", { id: 1 })).current, true);
  assert.equal((await call("fallback")).fallback.pool, "FRA");
  assert.equal((await call("without_pool", { pool: "HEL" })).resilientCents, 1200);
  assert.equal((await call("quote", { gb: 192, ceilingCents: 1200 })).answer.pool, "DUB");
  const report = await call("impact", { pool: "HEL" });
  assert.deepEqual(
    report.affected.map((i) => i.id),
    [0],
  );
  assert.deepEqual(report.unchanged, [2]);
  assert.deepEqual(db.read(), before);
  for (const [method, args] of [
    ["approve", {}],
    ["explain", { id: 2 }],
    ["check", { id: "1" }],
    ["decision", { scope: "other" }],
    ["without_pool", { pool: "IAD" }],
    ["quote", { gb: 0, ceilingCents: 5 }],
  ]) {
    await assert.rejects(call(method, args));
  }
  await assert.rejects(client.readResource({ uri: uri + "/1" }));
  db.approve(d.ref, "not-visible");
  const output = JSON.stringify([
    await call("explain", { id: 1 }),
    await client.readResource({ uri }),
  ]);
  for (const text of ["not-visible", "internal context", "local-owner", "secret-note", "IAD"])
    assert(!output.includes(text));
});
test("subscriptions wake for relevant changes and stop on unsubscribe", async (t) => {
  const { db, client, signals, uri, flush } = await session(t);
  let cursor = db.read().cursor;
  await client.subscribeResource({ uri });
  db.apply([{ kind: "offer", offer: offer("IAD", 80, 0, "US") }], db.read().version);
  ({ cursor } = await flush(cursor));
  assert.deepEqual(signals, []);
  db.apply([block], db.read().version);
  ({ cursor } = await flush(cursor));
  assert.deepEqual(signals, [uri]);
  const body = JSON.parse((await client.readResource({ uri })).contents[0].text);
  assert.equal(body.current.answer.pool, "FRA");
  await client.unsubscribeResource({ uri });
  db.approve(db.current(0).ref, "buy");
  await flush(cursor);
  assert.deepEqual(signals, [uri]);
});
test("client and server exercise the stdio transport", async () => {
  const result = await promisify(execFile)(process.execPath, ["examples/client.mjs"]);
  assert.match(result.stdout, /Read-only MCP/);
});
