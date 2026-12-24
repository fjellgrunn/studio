import { Journey, startSQL, digest, edits } from "../build/engine.mjs";
const sql = await startSQL();
for (const world of ["cup", "ledger"]) {
  for (const [mode, knownAt] of world === "cup"
    ? [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ]
    : [
        [0, 0],
        [0, 1],
        [1, 2],
        [2, 2],
      ]) {
    const lab = new Journey(sql, world, mode, knownAt);
    try {
      while (!lab.state?.complete) await lab.step();
      const answer =
        world === "cup"
          ? digest(lab.source, mode).scores
          : lab.source.balance();
      const drift = lab.check().findings.map((f) => f.code);
      if (!lab.verify().ok) throw Error("Copy failed");
      console.log(
        JSON.stringify({
          world,
          mode,
          knownAt,
          answer,
          recordCount: lab.state.count,
          copyVerified: true,
          drift,
        }),
      );
      await lab.undo();
    } finally {
      lab.close();
    }
  }
  const r = edits(world);
  console.log(
    JSON.stringify({
      world,
      stale: r.b.outcome.status,
      retry: r.retry.replayed,
      reviewed: r.resolved.outcome.status,
    }),
  );
}
