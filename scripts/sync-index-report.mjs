// Pin the two browser files until the PostgreSQL report module has a public source release.
// The browser build must work from a checkout with no other repository installed.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const target = new URL("../vendor/lib-postgresql/", import.meta.url);
const source = new URL("../../lib-postgresql/dist/", import.meta.url);
const banner =
  "// Generated from @fjell/lib-postgresql/report (Apache-2.0). Run node scripts/sync-index-report.mjs to update.\n";
const check = process.argv.includes("--check");
if (!check) await mkdir(target, { recursive: true });
for (const name of ["index-report.js", "index-report.d.ts"]) {
  const body = banner + (await readFile(new URL(name, source), "utf8"));
  const file = new URL(name, target);
  if (check) assert.equal(await readFile(file, "utf8"), body);
  else await writeFile(file, body);
}
