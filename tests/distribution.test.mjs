import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the README links to this Studio release and the hosted Decisions example", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const readme = readFileSync("README.md", "utf8");
  const links = [...readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(
    links.filter((url) => new URL(url).pathname.endsWith("/Fjell-Studio.zip")),
    [`https://github.com/fjellgrunn/studio/releases/download/v${version}/Fjell-Studio.zip`],
  );
  assert.ok(links.includes("https://getfjell.com/studio/decisions.html"));
});
