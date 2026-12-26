// node --import tsx lab/voice-cost.mjs. Synthetic 64 ms buffers, no devices.
import assert from "node:assert/strict";
import { loudness, Sentences } from "../ui/voice.ts";

function original(samples) {
  let sum = 0;
  for (const x of samples) sum += x * x;
  return Math.sqrt(sum / samples.length);
}
for (const scene of ["idle", "moving"]) {
  const buffers = Array.from({ length: 64 }, (_, n) =>
    Float32Array.from({ length: 1024 }, (_, i) =>
      scene === "idle" || n >= 45 ? 0 : (Math.sin(i / 3) * n) / 220,
    ),
  );
  function run(before) {
    const ear = new Sentences(16000);
    let writes = 0,
      last = "",
      length = 0;
    const start = performance.now();
    for (let i = 0; i < 4096; i++) {
      const samples = buffers[i % 64];
      const level = before ? original(samples) : loudness(samples);
      length += ear.push(samples, level)?.length ?? 0;
      const next = Math.min(
        1,
        (before ? original(samples) : level) * 5,
      ).toFixed(2);
      if (before || next !== last) writes++;
      last = next;
    }
    return { ms: performance.now() - start, writes, length };
  }
  for (const buffer of buffers)
    assert.equal(original(buffer), loudness(buffer));
  const results = Array.from({ length: 5 }, () => [run(true), run(false)]);
  const [before, after] = [0, 1].map(
    (i) => results.map((x) => x[i]).sort((a, b) => a.ms - b.ms)[2],
  );
  assert.equal(after.length, before.length);
  assert(after.writes < before.writes);
  console.log(scene, { before, after });
}
