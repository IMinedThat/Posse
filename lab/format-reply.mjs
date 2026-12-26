// npm run build && node --import tsx lab/format-reply.mjs
// Each sample opens the production UI with a fresh module cache and a mock stream.
// Startup ends when the composer mounts. Throttling starts afterwards.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const browser = await chromium.launch();
const short = "**Ready** to go.";
const long =
  "**Ready** with some *details* and `code` for this section.\n\n".repeat(100);
const asset = "**/formatted-*.js";
async function open(options) {
  const page = await openPage(browser, workspace([bot("main", "Helper")]), {
    still: true,
    ...options,
    before: () => {
      let seq = 10;
      window.pushReply = (run, text, part = "whole") => {
        const rows = [];
        const add = (kind, value) =>
          rows.push({
            seq: ++seq,
            run,
            kind,
            value,
            created: new Date().toISOString(),
          });
        if (part !== "end") add("user", "A small example");
        add("text", text);
        if (part !== "start") add("done", "completed");
        mock.push("main", rows);
      };
      window.whenPresent = (selector) =>
        new Promise((resolve, reject) => {
          const observer = new MutationObserver(() => {
            if (!document.querySelector(selector)) return;
            observer.disconnect();
            clearTimeout(timeout);
            resolve(performance.now());
          });
          const timeout = setTimeout(
            () => reject(Error("Missing " + selector)),
            6000,
          );
          observer.observe(document, { childList: true, subtree: true });
        });
      window.startup = whenPresent(".composer textarea");
      window.assets = () =>
        performance
          .getEntriesByType("resource")
          .filter((e) => e.name.includes("/formatted-"));
    },
  });
  await page.locator(".composer textarea").waitFor();
  return page;
}

async function close(page) {
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

async function measure(rate, text) {
  const page = await open();
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
  const result = await page.evaluate(async (text) => {
    if (assets().length) throw Error("Loaded Markdown at startup");
    const result = { startup: await window.startup };
    for (const run of ["first", "next"]) {
      const selector = "#turn-" + run + " .reply";
      const visible = whenPresent(selector);
      const formatted = whenPresent(selector + " strong");
      const start = performance.now();
      pushReply(run, text);
      const [raw, rich] = await Promise.all([visible, formatted]);
      result[run] = rich - start;
      if (run === "first") {
        result.visible = raw - start;
        result.asset = assets()[0].responseEnd - start;
        result.afterDownload = result.first - result.asset;
      }
    }
    if (assets().length !== 1) throw Error("Expected one Markdown chunk");
    return result;
  }, text);
  await close(page);
  return result;
}

async function timings() {
  let delay;
  for (const text of [short, long]) {
    for (const rate of [1, 4]) {
      const samples = [];
      for (let i = 0; i < 5; i++) samples.push(await measure(rate, text));
      const median = (key) =>
        Math.round(samples.map((s) => s[key]).sort((a, b) => a - b)[2]);
      if (text === short && rate === 1) delay = median("afterDownload");
      console.log(
        text.length,
        "characters at",
        rate,
        "× CPU slowdown, median ms",
        Object.fromEntries(Object.keys(samples[0]).map((k) => [k, median(k)])),
      );
    }
  }
  // Leave plenty of room for parsing and rendering on a busy machine, but
  // catch the ~300 ms Suspense delay even when the asset arrives promptly.
  assert(delay < 200, `First short reply took ${delay} ms after download`);
}

async function plain() {
  const page = await open({ width: 390, height: 800 });
  let requests = 0;
  await page.route(asset, (route) => {
    requests++;
    return route.abort();
  });
  await page.context().setOffline(true);
  const input = page.locator(".composer textarea");
  await input.pressSequentially("Hello");
  const elapsed = await page.evaluate(async () => {
    const visible = whenPresent("#turn-plain .reply");
    const start = performance.now();
    pushReply("plain", "Still here");
    return (await visible) - start;
  });
  assert.equal(
    await page.locator("#turn-plain .reply").textContent(),
    "Still here",
  );
  assert.equal(await input.inputValue(), "Hello");
  assert.equal(requests, 0);
  console.log("Offline plain reply, ms", Math.round(elapsed));
  await close(page);
}

async function slow() {
  const page = await open();
  let requests = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(asset, async (route) => {
    requests++;
    await gate;
    await route.fallback();
  });
  const first = page.locator("#turn-first .reply");
  const unsafe =
    " <img src=x> ![picture](https://example.invalid/x) [link](javascript:void)";
  const requested = page.waitForRequest(asset);
  await page.evaluate(() => pushReply("first", "**Re", "start"));
  await requested;
  assert.equal(await first.textContent(), "**Re");
  await page.evaluate((t) => pushReply("first", "ady**" + t, "end"), unsafe);
  await page.waitForTimeout(150);
  assert.equal(await first.textContent(), "**Ready**" + unsafe);
  assert.equal(await first.locator("img, a").count(), 0);
  await page.evaluate((t) => pushReply("second", t), short);
  await page.locator("#turn-second p.reply").waitFor();
  await page.evaluate(() => {
    window.drawn = whenPresent("#turn-second strong");
  });
  release();
  const delay = await page.evaluate(
    async () => (await drawn) - assets()[0].responseEnd,
  );
  assert.equal(await first.locator("strong").textContent(), "Ready");
  assert.equal(await first.locator("img, a").count(), 0);
  assert.equal(requests, 1);
  console.log("Slow asset, ms after download", Math.round(delay));
  await close(page);
}

async function dropped() {
  const page = await open();
  let requests = 0;
  await page.route(asset, (route) =>
    ++requests === 1 ? route.abort() : route.fallback(),
  );
  const failed = page.waitForEvent("requestfailed", (r) =>
    r.url().includes("/formatted-"),
  );
  await page.evaluate((t) => pushReply("first", t), short);
  await failed;
  await page.evaluate(() => pushReply("plain", "Still here"));
  await page.locator("#turn-plain .reply").waitFor();
  assert.equal(await page.locator("#turn-first .reply").textContent(), short);
  assert.equal(requests, 1);
  await page.evaluate((t) => pushReply("second", t), short);
  await page.locator("#turn-second strong").waitFor();
  assert.equal(await page.locator("#turn-first strong").textContent(), "Ready");
  assert.equal(requests, 2);
  await close(page);
  console.log("A later reply retried a dropped asset");
}

try {
  await plain();
  await slow();
  await timings();
  await dropped();
} finally {
  await browser.close();
}
