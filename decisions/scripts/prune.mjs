// TypeScript leaves removed entry points in an existing output tree. Only
// remove generated files with no corresponding source, never user content.
import { existsSync, readdirSync, unlinkSync } from "node:fs";
if (existsSync("dist")) {
  for (const file of readdirSync("dist")) {
    const stem = /^([\w-]+)\.(js|d\.ts)$/.exec(file)?.[1];
    if (stem && !existsSync("src/" + stem + ".ts")) unlinkSync("dist/" + file);
  }
}
