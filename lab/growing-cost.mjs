// Stream to the built UI in headless Chromium with an in-page controller.
//   node_modules/.bin/vite build --outDir build/growing/dist
//   (cd build/growing && node --import tsx ../../lab/growing-cost.mjs)
// Compare the same cases across builds. Times run from sending one event to
// the reply's DOM mutation, excluding the next layout and paint.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const header = "| Name | Address | Charge | Status |\n|---|---|---|---|\n";
const row = (i) => `| Item ${i} | Zone ${i % 8} | $1,540 | Pending |\n`;
const paragraph = (i) => `Item ${i} is **ready** for \`review\`.\n\n`;

async function measure(browser, kind, size, rate) {
  const prose = kind === "paragraphs";
  const closed = kind === "after table";
  const line = prose ? paragraph : row;
  const value =
    (prose ? "" : header) +
    Array.from({ length: size }, (_, i) => line(i)).join("") +
    (closed ? "\nConclusion:" : "");
  const events = [
    { seq: 3, run: "sample", kind: "user", value: "Write a report" },
    { seq: 4, run: "sample", kind: "text", value },
  ];
  const state = workspace([bot("main", "Helper")], {
    events: { main: events },
  });
  const page = await openPage(browser, state, { still: true });
  const reply = page.locator("#turn-sample .reply.rich-text");
  await reply.waitFor({ state: "attached" });
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
  const chunks = Array.from({ length: 25 }, (_, i) =>
    closed ? " More words." : line(size + i),
  );
  const samples = await reply.evaluate(async (element, chunks) => {
    let seq = 5;
    const times = [];
    for (const value of chunks) {
      await new Promise(requestAnimationFrame);
      const done = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Reply stalled")), 5000);
        const observer = new MutationObserver(() => {
          resolve(performance.now());
          clearTimeout(timer);
          observer.disconnect();
        });
        observer.observe(element, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      });
      const start = performance.now();
      window.mock.push("main", [
        { seq: seq++, run: "sample", kind: "text", value },
      ]);
      times.push((await done) - start);
    }
    return times.slice(4).sort((a, b) => a - b);
  }, chunks);
  if (!prose)
    assert.equal(
      await reply.locator("tbody tr").count(),
      size + (closed ? 0 : chunks.length),
    );
  if (closed)
    assert.equal(
      await reply.locator("p").textContent(),
      "Conclusion:" + chunks.join(""),
    );
  if (prose)
    assert.equal(await reply.locator("p").count(), size + chunks.length);
  assert.deepEqual(page.problems, []);
  await page.context().close();
  const ms = (p) => samples[Math.ceil(samples.length * p) - 1].toFixed(1);
  console.log(
    `${kind}, ${size}, ${rate}x CPU slowdown: median ${ms(0.5)} ms, p90 ${ms(0.9)} ms`,
  );
}

const browser = await chromium.launch();
try {
  for (const rate of [1, 4])
    for (const size of [10, 300])
      for (const kind of ["after table", "open table", "paragraphs"])
        await measure(browser, kind, size, rate);
} finally {
  await browser.close();
}
