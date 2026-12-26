// Run with node --import tsx lab/thread-cost.mjs. Median milliseconds per single-row batch.
import { absorb, blank } from "../ui/thread.ts";
import { strict as assert } from "node:assert";
const row = (seq, run, kind, value = "") => ({ seq, kind, run, value });
for (const n of [10, 1000, 10000, 50000]) {
  const start = absorb(
    blank,
    Array.from({ length: n }, (_, i) => [
      row(3 * i + 1, "r" + i, "user", "Question " + i),
      row(3 * i + 2, "r" + i, "text", "Ready."),
      ...(i === n - 1 ? [] : [row(3 * i + 3, "r" + i, "done")]),
    ]).flat(),
  );
  for (const what of ["text", "permission"]) {
    let prev = start,
      samples = [];
    for (let j = 0; j < 21; j++) {
      const rows = Array.from({ length: 10 }, (_, i) => [
        row(3 * n + 10 * j + i, "r" + (n - 1), what, "abc"),
      ]);
      const t = performance.now();
      for (const batch of rows) prev = absorb(prev, batch);
      samples.push((performance.now() - t) / 10);
    }
    assert.equal(
      prev.messages.at(-1).text,
      "Ready." + "abc".repeat(what === "text" ? 210 : 0),
    );
    console.log({
      n,
      what,
      medianMs: samples.slice(4).sort((a, b) => a - b)[8],
      cursor: prev.cursor,
    });
  }
}
