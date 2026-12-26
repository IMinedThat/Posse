// What moving faces cost, from the built window with a controller that only
// exists inside the page. Nothing listens on a port and nothing leaves it.
//   npm run build && node --import tsx lab/motion-cost.mjs [--save before] [--compare before]
//   node --import tsx lab/motion-cost.mjs --only "3 asleep" --seconds 1.8 --times 5
// Chromium without a window stands in for the Mac web view, so its numbers
// compare two versions. They are not what a Mac owner will see. The scenes take
// turns, because two at once would share the processor and spoil both.
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { bot, openPage, workspace } from "./mac-page.mjs";

const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const seconds = Number(option("seconds", 2)),
  times = Number(option("times", 3)),
  only = option("only")?.split(","),
  // Tries out a rule before it goes into a stylesheet.
  css = option("css");
// Flat ones are drawn by the avatar library, and symbols by our own styles.
const flat = [25, 26, 1, 2, 6, 7, 8, 9, 19, 20, 21, 22, 23, 24];
const symbols = [10, 11, 12, 13, 14, 15, 16, 17, 18];
const doing = ["Thinking", "Reading a page", "Searching the web", "Writing"];
// [who works, how many rows, what else is going on]
const scenes = {
  "nobody works": { ids: [], rows: 14 },
  "1 flat": { ids: flat.slice(0, 1), rows: 14 },
  "12 flat": { ids: flat.slice(0, 12), rows: 14 },
  "9 symbols": { ids: symbols, rows: 14 },
  "all 23": { ids: [...flat, ...symbols], rows: 23 },
  "all 23 still": { ids: [...flat, ...symbols], rows: 23, still: true },
  "all 23 hidden": { ids: [...flat, ...symbols], rows: 23, hidden: true },
  "3 asleep": { ids: [], asleep: true, height: 800, portraits: [26, 1] },
  asleep: { ids: [], rows: 14, asleep: true },
  // More than two minutes into that sleep.
  "asleep later": { ids: [], rows: 14, asleep: true, later: true },
  // Replies that failed and that nobody has opened, once the faces have settled.
  "6 failed": { ids: [], rows: 14, failed: 6 },
};
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const round = (n, by = 10) => Math.round(n * by) / by;

const browser = await chromium.launch();
const whole = await browser.newBrowserCDPSession();
// CPU seconds of every process of the browser, by what it does.
async function processes() {
  const { processInfo } = await whole.send("SystemInfo.getProcessInfo");
  const total = {};
  for (const { type, cpuTime } of processInfo)
    total[type] = (total[type] ?? 0) + cpuTime;
  return total;
}
async function measure({
  ids,
  rows,
  still,
  hidden,
  asleep,
  later,
  height = 1700,
  portraits,
  failed = 0,
}) {
  const idle = [...flat, ...symbols].filter((id) => !ids.includes(id));
  const shown = portraits ?? [...ids, ...idle].slice(0, rows);
  const bots = [
    bot("main", "Chief", { avatar: 25 }),
    ...shown.map((id, i) =>
      bot("b" + i, "Shape " + id, { avatar: id, color: "#c04cff" }),
    ),
  ];
  const state = workspace(bots);
  ids.forEach((_, i) => {
    state.counts.current["b" + i] = "running";
    state.counts.doing["b" + i] = doing[i % doing.length];
    state.counts.activeRuns["b" + i] = "r" + i;
  });
  state.counts.working = ids.length;
  for (let i = 0; i < failed; i++)
    state.counts.ended["b" + i] = {
      status: "error",
      reason: "busy",
      run: "r" + i,
      seq: 5,
    };
  const page = await openPage(browser, state, {
    // Tall enough for every row, so none of them rests offscreen.
    height,
    still,
    before: () => {
      let hidden = false;
      Object.defineProperty(document, "hidden", { get: () => hidden });
      Object.defineProperty(document, "visibilityState", {
        get: () => (hidden ? "hidden" : "visible"),
      });
      window.conceal = () => {
        hidden = true;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      // Bots with nothing to do doze off after three minutes. Not here.
      const wait = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) =>
        wait(run, ms === 180000 && window.drowsy ? 50 : ms, ...rest);
    },
  });
  await page.locator(".composer").waitFor();
  if (asleep) {
    await page.evaluate(() => (window.drowsy = true));
    await page.keyboard.press("Shift");
    await page.locator('.row .face[data-mood="asleep"]').first().waitFor();
    await page.evaluate(() => (window.drowsy = false));
  }
  if (ids.length)
    await page.waitForFunction(
      (n) => document.querySelectorAll(".row .face[data-busy]").length === n,
      ids.length,
    );
  if (css) await page.addStyleTag({ content: css });
  if (hidden) await page.evaluate(() => window.conceal());
  if (later)
    await page.evaluate(() => {
      for (const a of document.getAnimations())
        if (a.effect.getComputedTiming().iterations > 1) a.currentTime = 125000;
    });
  await page.waitForTimeout(failed ? 7500 : 1000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
        m.name,
        m.value,
      ]),
    );
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return (await metrics()).JSHeapUsedSize / 1e6;
  };
  const heapBefore = await heap();
  await page.waitForTimeout(300);
  const runs = [];
  for (let i = 0; i < times; i++) {
    const [a, cpu, at] = [
      await metrics(),
      await processes(),
      performance.now(),
    ];
    await page.waitForTimeout(seconds * 1000);
    const [b, cpu1] = [await metrics(), await processes()];
    const spent = (performance.now() - at) / 1000;
    const share = (key) => ((b[key] - a[key]) / spent) * 100;
    const used = (type) =>
      (((cpu1[type] ?? 0) - (cpu[type] ?? 0)) / spent) * 100;
    runs.push({
      main: share("TaskDuration"),
      script: share("ScriptDuration"),
      style: share("RecalcStyleDuration"),
      layout: share("LayoutDuration"),
      styles: (b.RecalcStyleCount - a.RecalcStyleCount) / spent,
      renderer: used("renderer"),
      drawing: used("GPU"),
    });
  }
  const heapAfter = await heap();
  // How evenly the page still draws. Asking costs a little, so it comes last.
  const frames = hidden
    ? undefined
    : await page.evaluate(async () => {
        const gaps = [];
        let last;
        for (let i = 0; i < 120; i++) {
          const now = await new Promise(requestAnimationFrame);
          if (last) gaps.push(now - last);
          last = now;
        }
        gaps.sort((a, b) => a - b);
        return {
          median: gaps[gaps.length >> 1],
          p95: gaps[Math.floor(gaps.length * 0.95)],
          late: gaps.filter((x) => x > 25).length,
        };
      });
  if (asleep) {
    await page.keyboard.press("Shift");
    await page.waitForFunction(() => !document.querySelector(".snore"));
  }
  if (page.problems.length) throw Error(page.problems.join("\n"));
  await page.context().close();
  return {
    ...Object.fromEntries(
      Object.keys(runs[0]).map((k) => [
        k,
        round(middle(runs.map((r) => r[k]))),
      ]),
    ),
    heap: round(heapAfter),
    grew: round(heapAfter - heapBefore, 100),
    ...(frames && {
      frame: round(frames.median),
      p95: round(frames.p95),
      late: frames.late,
    }),
  };
}
const results = {};
try {
  for (const [name, scene] of Object.entries(scenes))
    if (!only || only.includes(name)) results[name] = await measure(scene);
} finally {
  await browser.close();
}
const compared = option("compare");
const before =
  compared && JSON.parse(readFileSync(`.lab/motion/${compared}.json`, "utf8"));
console.log(
  `Percent of one core over ${seconds} s, middle of ${times}. Heap in MB, frames in ms.`,
);
console.table(results);
if (before) {
  console.log("Before (" + compared + ")");
  console.table(before);
}
const save = option("save");
if (save) {
  mkdirSync(".lab/motion", { recursive: true });
  writeFileSync(`.lab/motion/${save}.json`, JSON.stringify(results, null, 1));
}
