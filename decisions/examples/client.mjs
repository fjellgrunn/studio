import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const client = new Client({ name: "fjell-consumer", version: "0.1.0" });
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("./stdio.mjs", import.meta.url))],
    }),
  );
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 7);
  assert(tools.every((t) => t.annotations.readOnlyHint));
  async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert(!result.isError);
    return result.structuredContent;
  }
  const current = await call("decision");
  assert.equal(current.current.answer.pool, "HEL");
  const trial = await call("without_pool", { pool: "HEL" });
  assert.equal(trial.answer.pool, "FRA");
  assert.equal(trial.extraCents, 200);
  const impact = await call("impact", { pool: "HEL" });
  assert.deepEqual(
    impact.affected.map((row) => row.id),
    [0, 1],
  );
  assert.deepEqual(impact.unchanged, [2]);
  assert.deepEqual(await call("decision"), current);
  console.log("Read-only MCP", tools.map((t) => t.name).join(", "));
  console.log(JSON.stringify({ current: current.current.answer, trial, impact }, null, 2));
} finally {
  await client.close();
}
