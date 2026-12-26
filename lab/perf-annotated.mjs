// TZ=Europe/Paris node --import tsx lab/perf-annotated.mjs
import { annotated } from "../controller/briefing.ts";

for (const turns of [1, 10, 50, 200]) {
  for (const dated of [true, false]) {
    const history = Array.from({ length: turns }, (_, i) => ({
      prompt: "Hello",
      reply: "Ready",
      created: dated ? new Date(1762000000000 - i * 3600000) : undefined,
    }));
    for (let i = 0; i < 5; i++) annotated(history);
    const samples = Array.from({ length: 31 }, () => {
      const start = performance.now();
      annotated(history);
      return performance.now() - start;
    });
    const medianMs = samples.sort((a, b) => a - b)[15];
    console.log({ turns, dated, medianMs });
  }
}
