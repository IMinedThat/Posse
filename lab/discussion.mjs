// From the repo root, build and run entirely inside a disposable directory:
// node_modules/.bin/vite build --outDir build/discussion/dist
// (cd build/discussion && node --import tsx ../../lab/discussion.mjs)
// Compare medians on the same machine. This measures a synthetic input through
// the next microtask in the production UI, excluding paint and keyboard latency.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

async function open(browser, count) {
  const bots = [bot("main", "Helper"), bot("scout", "Scout")];
  const rooms = [
    {
      id: "room",
      name: "Fiction",
      active: [],
      members: bots.map(({ id }) => ({ id, role: "" })),
    },
  ];
  const page = await openPage(browser, workspace(bots, { rooms }), {
    still: true,
  });
  await page.evaluate((count) => {
    const original = window.fetch;
    const rows = Array.from({ length: count }, (_, i) => ({
      id: "q" + i,
      question: "Question " + i,
      summary: false,
      answers: ["main", "scout"].map((conversation) => ({
        id: "a" + i + conversation,
        conversation,
        speaker: conversation,
        model: "example",
        status: "done",
        reply: "A short reply to your question.",
      })),
    }));
    window.mock.rows = rows;
    window.fetch = async (url, init) => {
      if (url !== "/rooms") return original(url, init);
      const { op, after } = JSON.parse(init.body);
      if (op === "read")
        return Response.json(
          after ? rows.slice(rows.findIndex((q) => q.id === after)) : rows,
        );
      return original(url, init);
    };
  }, count);
  await page.locator(".room-row").click();
  await page
    .locator(".round")
    .last()
    .waitFor({ state: "attached", timeout: 20000 });
  assert.equal(await page.locator(".round").count(), count);
  assert.equal(await page.locator(".round .answer").count(), count * 2);
  return page;
}

async function measure(browser, rounds, rate) {
  const page = await open(browser, rounds);
  await page.waitForTimeout(300);
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
  const result = await page.evaluate(async () => {
    const field = document.querySelector(".discussion textarea");
    const send = document.querySelector('.discussion [aria-label="Send"]');
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set;
    if (!send.disabled) throw Error("Expected an empty draft");
    const samples = [],
      control = [];
    for (let i = 0; i < 16; i++) {
      await new Promise(requestAnimationFrame);
      const value = field.value + "x";
      const start = performance.now();
      set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      samples.push(performance.now() - start);
      // The native setter alone changes value. React also commits defaultValue.
      if (
        field.defaultValue !== value ||
        field.value !== value ||
        send.disabled
      )
        throw Error("Draft was not committed within the measured interval");
      const same = performance.now();
      set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      control.push(performance.now() - same);
    }
    const median = (times) =>
      +times
        .slice(3)
        .sort((a, b) => a - b)[6]
        .toFixed(1);
    return { inputMs: median(samples), unchangedMs: median(control) };
  });
  console.log({ rounds, rate, ...result });
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

async function checkDiscussion(browser) {
  const page = await open(browser, 2);
  const field = page.locator(".discussion textarea");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    // The offline HTTP fixture has no secure-context UUID API.
    let serial = 0;
    crypto.randomUUID ??= () => "question-" + ++serial;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.mock.copied = text;
        },
      },
    });
    const original = window.fetch;
    window.fetch = async (url, init) => {
      if (url !== "/rooms") return original(url, init);
      const action = JSON.parse(init.body);
      const { op, text, id } = action;
      if (op === "read" || op === "list") return original(url, init);
      const { rows } = window.mock;
      window.mock.action = action;
      if (op === "ask" || op === "summarize") {
        const summary = op === "summarize";
        rows.push({
          id,
          question: text,
          summary,
          answers: [
            {
              ...rows[0].answers[1],
              id: "reply-" + id,
              status: summary ? "done" : "queued",
              reply: summary ? "Together" : "",
            },
            ...(summary ? [] : [{ ...rows[0].answers[0], id: "done-" + id }]),
          ],
        });
      } else if (op === "stop") rows.at(-1).answers[0].status = "cancelled";
      else if (op === "delete") window.mock.rooms = [];
      return Response.json({});
    };
  });
  await field.fill("A new question");
  await field.press("Control+Enter");
  await page.locator('.answer[data-status="queued"]').waitFor();
  const action = () => page.evaluate(() => window.mock.action);
  const ask = await action();
  assert.equal(ask.target, undefined);
  assert.equal(ask.text, "A new question");
  assert.equal(ask.after, "q1");
  await page.evaluate(() => {
    Object.assign(window.mock.rows.at(-1).answers[0], {
      status: "running",
      reply: "Partial reply",
    });
    window.mock.roster.bots[0].avatar = 26;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.getByText("Partial reply", { exact: true }).waitFor();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".round .face")
        .style.getPropertyValue("--seed") === "26",
  );
  await field.fill("Keep this draft");
  assert.ok(await page.locator('.discussion [aria-label="Send"]').isDisabled());
  await button("Stop scout").click();
  await page.locator('.answer[data-status="cancelled"]').waitFor();
  const stop = await action();
  assert.equal(stop.id, "reply-" + ask.id);
  assert.equal(stop.after, ask.id);
  await button("Copy scout reply").last().click();
  assert.equal(await page.evaluate(() => window.mock.copied), "Partial reply");
  await page.getByLabel("Summarize with").selectOption("scout");
  await button("Summarize replies").click();
  await page.getByText("Summarize the replies", { exact: true }).waitFor();
  assert.equal((await action()).target, "scout");
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Show details").waitFor();
  assert.equal(await field.inputValue(), "Keep this draft");
  assert.deepEqual(await page.locator(".round .mine").allTextContents(), [
    "Question 0",
    "Question 1",
    "A new question",
    "Summarize the replies",
  ]);
  await button("Show details").click();
  await button("Delete group chat").click();
  await button("Delete permanently").click();
  await page.locator(".discussion").waitFor({ state: "detached" });
  assert.equal((await action()).op, "delete");
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

const browser = await chromium.launch();
try {
  await checkDiscussion(browser);
  for (const [rounds, rate] of [
    [5, 1],
    [100, 1],
    [500, 1],
    [1000, 1],
    [5, 4],
    [500, 4],
  ])
    await measure(browser, rounds, rate);
} finally {
  await browser.close();
}
