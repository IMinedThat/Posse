// npm run build && node --import tsx lab/perf-roster.mjs
// Headless Chromium with a mock controller and two populated chats. Times
// measure input handling and switching until the last reply is in the DOM.
// They exclude paint and have no machine-dependent pass threshold.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

function history(id) {
  let seq = 5;
  return Array.from({ length: 60 }, (_, i) => {
    const row = (kind, value) => ({
      seq: ++seq,
      run: id + "-" + i,
      created: new Date(Date.UTC(2026, 11, 25, 10, i)).toISOString(),
      kind,
      value,
    });
    return [
      row("user", "Question " + i),
      row("text", "Here are some words to read."),
      row("done", ""),
    ];
  }).flat();
}

async function measure() {
  const frame = () => new Promise(requestAnimationFrame);
  const median = (xs) =>
    +xs.toSorted((a, b) => a - b)[xs.length >> 1].toFixed(2);
  const field = document.querySelector(".composer textarea");
  const set = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set;
  const inputs = [],
    switches = [];
  let mutations = 0;
  const observer = new MutationObserver(
    (records) => (mutations += records.length),
  );
  const roster = document.querySelector(".roster");
  for (let i = 0; i < 15; i++) {
    await frame();
    observer.observe(roster, {
      childList: true,
      attributes: true,
      characterData: true,
      subtree: true,
    });
    const start = performance.now();
    set.call(field, field.value + "x");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    inputs.push(performance.now() - start);
    mutations += observer.takeRecords().length;
    observer.disconnect();
  }
  if (field.value !== "x".repeat(15)) throw Error("Draft was lost");
  for (let i = 0; i < 8; i++) {
    await frame();
    await frame();
    const id = i % 2 ? "main" : "b1";
    const button = roster.querySelector('[data-placement="' + id + '"]');
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Chat did not open")), 15000);
      const watch = new MutationObserver(() => {
        if (document.querySelector("#turn-" + id + "-59 .reply")) {
          watch.disconnect();
          clearTimeout(timer);
          resolve(performance.now());
        }
      });
      watch.observe(document.body, { childList: true, subtree: true });
    });
    const start = performance.now();
    button.click();
    switches.push((await ready) - start);
  }
  // Discard warmup samples, including the first time each chat opens.
  return {
    inputMs: median(inputs.slice(4)),
    switchMs: median(switches.slice(3)),
    mutations,
  };
}

const browser = await chromium.launch();
try {
  for (const [size, groups, pins, cpu] of [
    [2, 1, 0, 1],
    [100, 10, 50, 1],
    [1000, 1, 0, 1],
    [1000, 100, 100, 1],
    [1000, 100, 500, 1],
    [1000, 100, 500, 4],
  ]) {
    const bots = Array.from({ length: size }, (_, i) =>
      bot(i ? "b" + i : "main", "Helper " + i, {
        category: "Group " + (i % groups),
      }),
    );
    const mock = workspace(bots, {
      events: { main: history("main"), b1: history("b1") },
    });
    const page = await openPage(browser, mock, {
      still: true,
      preferences: { pinnedBots: bots.slice(2, 2 + pins).map((b) => b.id) },
    });
    await page.locator("#turn-main-59 .reply").waitFor({ state: "attached" });
    await page.waitForTimeout(300);
    assert.equal(await page.locator(".roster [data-placement]").count(), size);
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: cpu });
    const times = await page.evaluate(measure);
    console.log(JSON.stringify({ size, groups, pins, cpu, ...times }));
    assert.deepEqual(page.problems, []);
    await page.context().close();
  }
} finally {
  await browser.close();
}
