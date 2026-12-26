// node lab/find-cost.mjs [path to another version of ui/find.ts]
// Median milliseconds per search in headless Chromium. Includes DOM traversal
// and Range creation for ranges(), excluding fixture setup, layout and paint.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { chromium } from "playwright";

const source = readFileSync(process.argv[2] ?? "ui/find.ts", "utf8");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true });
  await page.addScriptTag({
    content: stripTypeScriptTypes(source).replaceAll("export ", ""),
  });
  const session = await page.context().newCDPSession(page);
  console.log("Chromium", browser.version());
  for (const rate of [1, 4]) {
    await session.send("Emulation.setCPUThrottlingRate", { rate });
    const results = await page.evaluate(() => {
      const rows = [];
      function measure(name, length, run, count) {
        const sample = () => {
          const start = performance.now();
          let passes = 0;
          do {
            if (run().length !== count)
              throw Error(name + " wrong match count");
            passes++;
          } while (performance.now() - start < 10);
          return (performance.now() - start) / passes;
        };
        sample();
        const times = Array.from({ length: 7 }, sample).sort((a, b) => a - b);
        rows.push({ name, length, matches: count, ms: +times[3].toFixed(3) });
      }

      const turn = document.createElement("article");
      document.body.append(turn);
      for (const n of [32000, 64000, 128000]) {
        const text =
          "This sample has spaces inside a long paragraph with some ordinary words. "
            .repeat(n / 70 + 1)
            .slice(0, n) + " lastone";
        const pieces = [{ block: 1, text }];
        turn.innerHTML = '<div class="reply"><p></p></div>';
        turn.querySelector("p").textContent = text;
        const [hit] = spots(pieces, "lastone");
        if (hit.from[1] !== n + 1 || hit.to[1] !== text.length)
          throw Error("wrong prose offsets");
        measure("spots prose", text.length, () => spots(pieces, "lastone"), 1);
        measure("ranges prose", text.length, () => ranges(turn, "lastone"), 1);
      }

      const section = `<h2>Route through İstanbul 🚲</h2>
        <p>Start by the <strong>copper</strong> \n <em>lantern</em> near the station.
        Follow the canal past the old bridge and turn left by the library.</p>
        <ul><li>Walk to the park. <a>Map</a></li><li>Stop for café au lait.</li></ul>
        <pre><code>next_stop = "ΟΔΟΣ"\n    print(next_stop)</code></pre>
        <p>copper</p><p>lantern</p><button>copper lantern</button>`;
      const count = 128;
      turn.innerHTML = '<div class="reply">' + section.repeat(count) + "</div>";
      const pieces = [];
      for (const block of turn.querySelectorAll("h2, p, li, pre")) {
        const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        while (walk.nextNode())
          pieces.push({ block, text: walk.currentNode.data });
      }
      const length = pieces.reduce((n, piece) => n + piece.text.length, 0);
      const query = "copper lantern";
      for (const range of ranges(turn, query))
        if (range.toString() !== "copper \n lantern")
          throw Error("wrong mixed range");
      measure("spots mixed", length, () => spots(pieces, query), count);
      measure("ranges mixed", length, () => ranges(turn, query), count);
      return rows;
    });
    console.log("CPU slowdown", rate);
    console.table(results);
  }
} finally {
  await browser.close();
}
