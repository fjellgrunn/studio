// Install the local @fjell/decisions and @fjell/lib-fs candidates together.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StoredDecisions, inspectArchive } from "@fjell/decisions/store";
import { FilesystemDecisionStore } from "@fjell/lib-fs/decisions";
import { seed, block } from "./setup.mjs";

const directory = await mkdtemp(join(tmpdir(), "fjell-example-"));
const access = { scope: "example/eu", actor: "desktop", authorize: () => true };
const clock = () => Date.UTC(2030, 0, 1, 9);
function open() {
  return new StoredDecisions(new FilesystemDecisionStore(directory), access, clock);
}

try {
  const writer = open();
  const before = await writer.initialize(seed);
  const original = await writer.current(0);
  await writer.apply([block], before.version);
  assert.equal((await writer.approve(original.ref, "old")).status, "withdrawn");
  const next = await writer.current(0);
  const saved = await writer.approve(next.ref, "reserve-0");
  assert.equal(saved.status, "applied");

  const restarted = open();
  const retry = await restarted.approve(next.ref, "reserve-0");
  assert.deepEqual(retry, { status: "replayed", receipt: saved.receipt });
  const files = new FilesystemDecisionStore(directory);
  const first = await inspectArchive(access, (scope) => files.revision(scope, 1));
  console.log(
    JSON.stringify({
      original: first.state.goals[0].head.answer.pool,
      approved: retry.receipt.after.pool,
      revision: retry.receipt.after.revision,
      retry: retry.status,
      cursor: (await restarted.read()).cursor,
    }),
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
