// The whole Settings window with made-up usage. Nothing is shown, sent or saved,
// and nothing listens on a port.
//   npm run build && node --import tsx lab/usage-window.mjs [folder for pictures]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { bot, controllerSource, openPage, workspace } from "./mac-page.mjs";
import {
  bands,
  edges,
  remembered,
  series,
  tickLabel,
  ticks,
} from "../ui/usage-data.ts";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

// Made-up usage, answered inside the page. Each kind is one shape of history.
function before() {
  const fallback = window.fetch;
  const mock = window.mock;
  mock.alert = null;
  const person = { source: "Person", routine: null, title: null };
  const people = [
    ["main", "North"],
    ["scout", "South"],
    ["c", "Harbor"],
    ["d", "Meadow"],
  ];
  const seed = (i, k) => {
    const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const row = (bucket, runs, more = {}) => ({
    bucket,
    bot: "main",
    name: "North",
    ...person,
    auth: "chatgpt",
    model: "gpt-6.2-sol",
    runs,
    measured: runs,
    priced: 0,
    input: String(runs * 5200),
    output: String(runs * 840),
    cached: String(runs * 1900),
    cost: null,
    ...more,
  });
  const api = (runs) => ({
    auth: "anthropic",
    model: "claude-opus-5-6",
    priced: runs,
    cost: String(runs * 0.0173),
  });
  function rows(kind, last, all) {
    const out = [];
    const at = Array.from({ length: last + 1 }, (_, i) => i);
    const routine = (id, title) => ({ source: "Routines", routine: id, title });
    if (kind === "typical")
      for (const i of at) {
        const some = (k, n) => Math.round(seed(i, k) * n);
        const each = [
          row(i, 3 + some(1, 11)),
          row(i, some(2, 6), { ...routine("r1", "Morning brief") }),
          row(i, some(3, 4), {
            ...routine("r2", "Inbox sweep"),
            ...api(some(3, 4)),
          }),
          row(i, some(4, 5), { source: "Delegated" }),
        ];
        if (all)
          people.slice(1).forEach(([bot, name], k) => {
            each.push(row(i, some(5 + k, 7 - k), { bot, name }));
          });
        out.push(...each.filter((r) => r.runs));
      }
    if (kind === "sparse") out.push(row(Math.max(0, last - 2), 1));
    if (kind === "dense")
      for (const i of at)
        for (let k = 0; k < 14; k++) {
          const runs = Math.round(seed(i, k) ** 2 * (900 / (k + 1)));
          if (runs)
            out.push(
              row(i, runs, {
                bot: "b" + k,
                name: k === 9 || k === 10 ? "Twin" : "Bot " + (k + 1),
                ...(k % 3 === 1 ? routine("r" + k, "Routine " + (k + 1)) : {}),
                ...(k % 3 === 2 ? { source: "Delegated" } : {}),
                ...(k % 4 === 3 ? api(runs) : {}),
              }),
            );
        }
    if (kind === "long")
      for (const i of at) {
        const long = [
          "Quarterly supplier contract renewals and follow-up reminders for the operations team",
          "Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen",
          "Weekly plan",
        ];
        long.forEach((title, k) =>
          out.push(
            row(i, 1 + Math.round(seed(i, k) * 9), {
              ...routine("l" + k, title),
              bot: "l" + k,
              name: title.slice(0, 60),
              model:
                k === 1
                  ? "vendor/experimental-long-context-preview-2026-12-01"
                  : "gpt-6.2-sol",
            }),
          ),
        );
      }
    if (kind === "uneven")
      for (const i of at) {
        out.push(row(i, i === 1 ? 640 : i % 2));
        // Failed runs report nothing, so only part of this is known.
        if (i % 2 === 0)
          out.push(
            row(i, 6, {
              source: "Delegated",
              ...api(2),
              measured: 2,
              input: "9000",
              output: "700",
              cached: "0",
            }),
          );
        if (i === last)
          out.push(
            row(i, 2, {
              ...routine("r", "Morning brief"),
              measured: 0,
              input: null,
              output: null,
              cached: null,
            }),
          );
      }
    return out.filter((r) => r.runs);
  }
  window.fetch = async (path, init) => {
    if (!String(path).startsWith("/preferences?")) return fallback(path, init);
    const input = JSON.parse(init.body);
    if (input.op === "usageHistory") {
      mock.asked = input;
      if (mock.slow) await new Promise((r) => (mock.answer = r));
      if (mock.broken) return Response.json({}, { status: 500 });
      const last = input.edges
        .slice(0, -1)
        .findLastIndex((t) => t <= Date.now());
      return Response.json({
        rows: last < 0 ? [] : rows(mock.kind, last, input.all),
      });
    }
    if (input.op === "usageAlert") mock.alert = input.value;
    // The model page of a bot asks for this.
    if (input.op === "accounts")
      return Response.json({
        keys: { "api-key": {}, anthropic: {}, gemini: {} },
      });
    if (input.op === "manageUsage") mock.managed = input.provider;
    return Response.json({
      usage_alert: mock.alert,
      memory: "",
      identity_revision: 7,
      auth: mock.billed ? "anthropic" : "chatgpt",
      remote_model: "gpt-6.2-sol",
      subscription: !mock.billed,
      input_rate: "3",
      output_rate: "15",
      usage:
        mock.kind === "zero"
          ? []
          : [
              {
                model: "gpt-6.2-sol",
                auth: "chatgpt",
                input: "1840200",
                output: "291400",
                cached: "702000",
                turns: "372",
                measured: "360",
                estimate: null,
                priced: "0",
              },
              {
                model: "claude-opus-5-6",
                auth: "anthropic",
                input: "88400",
                output: "14280",
                cached: "0",
                turns: "21",
                measured: "17",
                estimate: "0.4794",
                priced: "17",
              },
              {
                model: "qwen2.5:7b",
                auth: "none",
                input: "4100",
                output: "900",
                cached: "0",
                turns: "6",
                measured: "6",
                estimate: null,
                priced: "0",
              },
            ],
    });
  };
}

// The numbers behind the graph.
{
  const labels = (max, metric) => {
    const all = ticks(max, metric);
    return all.map((v) => tickLabel(v, all, metric));
  };
  assert.deepEqual(labels(1, "Runs"), ["0", "1"]);
  assert.deepEqual(labels(3, "Runs"), ["0", "1", "2", "3"]);
  assert.deepEqual(labels(17, "Runs"), ["0", "5", "10", "15", "20"]);
  assert.deepEqual(labels(3870000, "Tokens"), ["0", "1M", "2M", "3M", "4M"]);
  assert.deepEqual(labels(0.000012, "API cost"), [
    "$0",
    "$0.000005",
    "$0.000010",
    "$0.000015",
  ]);
  assert.deepEqual(labels(9, "API cost"), [
    "$0",
    "$2.50",
    "$5.00",
    "$7.50",
    "$10.00",
  ]);
  for (let max = 1e-6; max < 1e10; max *= 1.7)
    for (const metric of ["Runs", "Tokens", "API cost"]) {
      const whole = metric !== "API cost" ? Math.ceil(max) : max;
      const all = ticks(whole, metric);
      assert(all.at(-1) >= whole * 0.999 && all.length <= 5, whole + metric);
      const names = all.map((v) => tickLabel(v, all, metric));
      assert.equal(new Set(names).size, all.length, String(names));
    }
  // Edges of a stack touch where a band is empty and never cross.
  let state = 7;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 200; round++) {
    const size = 1 + Math.floor(random() * 12);
    const stack = edges(
      Array.from({ length: 5 }, () =>
        Array.from({ length: size }, () =>
          random() < 0.4 ? 0 : random() ** 4 * 1e4,
        ),
      ),
    );
    for (let i = 0; i < size; i++)
      for (let k = 1; k < stack.length; k++)
        assert(stack[k][i] >= stack[k - 1][i]);
  }
  const row = (bot, runs) => ({
    bucket: 0,
    bot,
    name: bot,
    routine: null,
    title: null,
    source: "Person",
    model: "m",
    auth: "chatgpt",
    runs,
    measured: 0,
    priced: 0,
    input: null,
    output: null,
    cached: null,
    cost: null,
  });
  // Names keep their color when others pass them or leave, and nothing is
  // lost in the shared band.
  const seen = remembered("Bot");
  const paint = (rows) => {
    const { list, total } = series(rows, 1, "Bot");
    const all = bands(list, "Runs", seen);
    assert.equal(
      all.reduce((n, b) => n + b.sum.runs, 0),
      total.sum.runs,
    );
    assert.equal(new Set(all.map((b) => b.slot)).size, all.length);
    return Object.fromEntries(all.map((b) => [b.name, b.slot]));
  };
  assert.deepEqual(paint([row("a", 9), row("b", 5)]), { a: 0, b: 1 });
  assert.deepEqual(paint([row("b", 9), row("c", 7), row("a", 1)]), {
    a: 0,
    b: 1,
    c: 2,
  });
  assert.deepEqual(paint([row("c", 1)]), { c: 2 });
  const many = "abcdefgh".split("").map((name, i) => row(name, 20 - i));
  assert.equal(paint(many)["3 others"], 5);
  // One name alone keeps it. Unknown tokens are listed and not left out.
  assert.equal(paint(many.slice(0, 6)).f, 5);
  const { list } = series(many.slice(0, 2), 1, "Bot");
  assert.equal(bands(list, "Tokens", remembered("Bot")).length, 2);
  assert.equal(bands(list, "API cost", remembered("Bot")).length, 0);
}

const team = [
  bot("main", "North"),
  bot("scout", "South"),
  bot("c", "Harbor"),
  bot("d", "Meadow"),
];
const friday = "2026-12-25T15:20:00-05:00";
const browser = await chromium.launch({ headless: true });
async function open(kind, options = {}) {
  const page = await openPage(
    {
      async newContext(settings) {
        const context = await browser.newContext({
          ...settings,
          locale: "en-US",
          timezoneId: "America/New_York",
        });
        await context.clock.setFixedTime(new Date(options.now ?? friday));
        return context;
      },
    },
    workspace(team, { kind, billed: options.billed, slow: options.slow }),
    { before, still: true, scale: 2, ...options },
  );
  page.click_ = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.locator(".account-link").click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await page.locator(".preferences nav button", { hasText: "Usage" }).click();
  // Settings opens from the wide window. A phone has another way there.
  if (options.phone) await page.setViewportSize({ width: 390, height: 844 });
  if (!options.slow) await ready(page);
  return page;
}
const ready = (page) => page.locator('.usage[aria-busy="false"]').waitFor();
async function choose(page, what) {
  for (const name of what) {
    if (["Tokens", "API cost", "Runs"].includes(name))
      await page.locator(".usage-tiles button", { hasText: name }).click();
    else if (["Source", "Bot", "Routine", "Provider", "Model"].includes(name))
      await page.getByLabel("List by").selectOption(name);
    else if (["one", "all"].includes(name))
      await page.getByLabel("Usage scope").selectOption(name);
    else await page.click_(name);
    await ready(page);
  }
}
const number = (text) => Number(text.replace(/[^0-9.]/g, ""));
// What has to be true of every state, whatever it shows.
async function check(page, name) {
  const wrong = await page.evaluate(() => {
    const out = [];
    const all = (s) => [...document.querySelectorAll(s)];
    const place = document.querySelector(".preference-page");
    if (place.scrollWidth > place.clientWidth + 1) out.push("scrolls sideways");
    for (const el of all(".usage button, .usage select"))
      if (
        !el.closest(".usage-legend, .usage-tiles") &&
        el.offsetParent &&
        el.offsetHeight > 28
      )
        out.push(el.textContent);
    if (all(".usage-overview select").length) out.push("menus at first sight");
    const plot = document.querySelector(".usage-plot");
    const svg = plot.querySelector("svg");
    if (svg) {
      if (Math.abs(svg.clientWidth - plot.clientWidth) > 1)
        out.push("stretched");
      const boxes = all(".usage-plot text").map((t) =>
        t.getBoundingClientRect(),
      );
      const edge = plot.getBoundingClientRect();
      if (boxes.some((b) => b.left < edge.left - 2 || b.right > edge.right + 2))
        out.push("axis text outside");
      if (
        boxes.some((a, i) =>
          boxes.some(
            (b, k) =>
              k > i &&
              a.left < b.right &&
              b.left < a.right &&
              a.top < b.bottom - 2 &&
              b.top < a.bottom - 2,
          ),
        )
      )
        out.push("axis text overlaps");
    }
    return out;
  });
  assert.deepEqual(wrong, [], name);
  assert.deepEqual(page.problems, [], name);
}
async function shot(page, name) {
  await check(page, name);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
}
async function over(page, part) {
  const plot = page.locator(".usage-plot");
  const { width } = await plot.boundingBox();
  await plot.hover({ position: { x: width * part, y: 70 } });
  await page.locator(".usage-tip").waitFor();
}
const read = (page) =>
  page.evaluate(() => {
    const text = (s) =>
      [...document.querySelectorAll(s)].map((x) => x.textContent);
    return {
      total: text(".usage output")[0],
      caption: text(".usage-total p")[0],
      tiles: text(".usage-tiles b"),
      legend: text(".usage-legend b"),
      names: text(".usage-legend span"),
      slots: [...document.querySelectorAll(".usage-legend i")].map(
        (i) => i.dataset.slot,
      ),
      tip: text(".usage-tip span b"),
    };
  });

// One look of the window. Each has pages of its own, so all run side by side.
async function look(dark, phone) {
  const where = (dark ? "dark" : "light") + (phone ? "-390" : "-1220");
  let page = await open("typical", { dark, phone });
  await shot(page, "week-" + where);
  if (!phone)
    assert(
      await page.evaluate(
        () =>
          document.querySelector(".usage-plot").getBoundingClientRect().bottom <
          document.querySelector(".preference-page").getBoundingClientRect()
            .bottom,
      ),
      "The graph fits without scrolling",
    );
  // The first look is in plain words, about all bots and this week.
  assert.equal((await read(page)).caption, "runs this week · all bots");
  assert.deepEqual((await read(page)).names, ["You", "Routines", "Bots"]);
  // Every number on the page is the same number.
  for (const [i, metric] of ["Runs", "Tokens", "API cost"].entries()) {
    for (const group of ["By source", "By bot", "By routine"]) {
      await choose(page, [metric, group]);
      await check(page, metric + group);
      const { total, legend, tiles } = await read(page);
      const sum = legend.reduce((n, v) => n + number(v), 0);
      assert(Math.abs(sum - number(total)) < 1e-6, metric + group);
      assert.equal(tiles[i], total);
    }
    for (const group of ["Source", "Bot", "Routine", "Provider", "Model"]) {
      await choose(page, [group]);
      const cells = await page
        .locator(`.usage-table td:nth-child(${i + 2})`)
        .allTextContents();
      const sum = cells.reduce((n, v) => n + number(v), 0);
      const { total } = await read(page);
      assert(Math.abs(sum - number(total)) < 1e-6, metric + group);
    }
  }
  // Comparing bots counts all of them, and the page says so.
  assert.equal(await page.getByLabel("Usage scope").inputValue(), "all");
  await choose(page, ["Runs", "By bot"]);
  assert.equal((await read(page)).caption, "runs this week · all bots");
  assert.deepEqual((await read(page)).names.sort(), [
    "Harbor",
    "Meadow",
    "North",
    "South",
  ]);
  const colors = async () => {
    const { names, slots } = await read(page);
    return Object.fromEntries(names.map((n, i) => [n, slots[i]]));
  };
  const first = await colors();
  await choose(page, ["Previous week"]);
  assert.deepEqual(await colors(), first);
  assert.equal((await read(page)).caption, "runs · Dec 14 – 20 · all bots");
  await choose(page, ["Today", "one", "By source"]);
  await page.getByText("Dec 21 – 27", { exact: true }).waitFor();
  await page.locator(".usage-overview").scrollIntoViewIfNeeded();
  // The tooltip has every part and their total.
  await over(page, 0.4);
  const { tip } = await read(page);
  assert.equal(
    tip.slice(0, -1).reduce((n, v) => n + number(v), 0),
    number(tip.at(-1)),
  );
  await shot(page, "tooltip-" + where);
  // Past today there is nothing to point at.
  await page.locator(".usage-plot").hover({
    position: {
      x: (await page.locator(".usage-plot").boundingBox()).width - 4,
      y: 70,
    },
  });
  await page.locator(".usage-tip").waitFor({ state: "detached" });
  // The same with the keyboard.
  const slider = page.getByRole("slider");
  await slider.focus();
  assert.equal(await slider.getAttribute("aria-valuenow"), "4");
  assert.match(
    await slider.getAttribute("aria-valuetext"),
    /^Fri, Dec 25, so far, \d+ Runs, You \d+/,
  );
  await slider.press("Home");
  await slider.press("ArrowLeft");
  await slider.press("ArrowRight");
  assert.equal(await slider.getAttribute("aria-valuenow"), "1");
  await page.locator(".usage-tip").getByText("Tue, Dec 22").waitFor();
  await shot(page, "keyboard-" + where);
  await slider.press("End");
  await slider.press("ArrowRight");
  assert.equal(await slider.getAttribute("aria-valuenow"), "4");
  // A name in the legend sets its band apart, by pointer and by key.
  const routines = page.locator(".usage-legend button", {
    hasText: "Routines",
  });
  await routines.focus();
  await routines.press("Enter");
  await page.locator(".usage-tip").waitFor({ state: "detached" });
  assert.equal(await page.locator(".usage-plot g[data-dim]").count(), 2);
  await shot(page, "legend-" + where);
  await routines.press("Enter");
  assert.equal(await page.locator(".usage-plot g[data-dim]").count(), 0);
  await choose(page, ["Day"]);
  assert.equal(await page.evaluate(() => mock.asked.edges.length), 25);
  await shot(page, "day-" + where);
  await choose(page, ["Month"]);
  assert.equal(await page.evaluate(() => mock.asked.edges.length), 32);
  await shot(page, "month-" + where);
  // Everything else is further down.
  await choose(page, ["Week", "Model"]);
  await page
    .locator(".usage-heading")
    .evaluate((e) => e.scrollIntoView({ block: "start" }));
  await shot(page, "details-" + where);
  await page.click_("Refresh usage");
  await ready(page);
  await page.context().close();

  page = await open("typical", { dark, phone, billed: true });
  await page.getByLabel("Alert at estimated spend").fill("5");
  await page.click_("Save alert");
  await page.getByText("Alert set for $5.00. $0.4794 estimated").waitFor();
  await page.getByLabel("Alert at estimated spend").fill("0.4");
  await page.click_("Save alert");
  await page.getByText("Estimated spend reached $0.40").waitFor();
  await page.getByText("All retained runs of this bot").click();
  await page.getByText("21 runs · 17 measured").waitFor();
  await page
    .locator(".usage-card")
    .evaluate((e) => e.scrollIntoView({ block: "start" }));
  await shot(page, "spending-" + where);
  await page.context().close();

  for (const [kind, set, part] of [
    ["zero", []],
    ["sparse", ["Month"], 0.75],
    ["dense", ["all", "Month", "By bot"], 0.3],
    ["long", ["By routine"], 0.2],
    ["uneven", ["Tokens"], 0.05],
  ]) {
    page = await open(kind, { dark, phone });
    await choose(page, set);
    if (phone)
      await page
        .locator(".usage-plot")
        .evaluate((e) => e.scrollIntoView({ block: "end" }));
    if (part) await over(page, part);
    await shot(page, kind + "-" + where);
    const { total, legend } = await read(page);
    if (kind === "zero") {
      await page.getByText("No runs this week.").waitFor();
      await choose(page, ["API cost"]);
      assert.equal((await read(page)).total, "—");
    }
    if (kind === "sparse") assert.equal(total, "1");
    if (kind === "dense") {
      assert.equal(legend.length, 6);
      await page.getByText("9 others").first().waitFor();
      await choose(page, ["Bot"]);
      assert.equal(await page.locator(".usage-table tbody tr").count(), 14);
      // Two bots with one name can be told apart.
      assert.equal(await page.getByText(/^Twin · b/).count(), 2);
      await check(page, "dense table");
    }
    if (kind === "long") {
      for (const group of ["By bot", "Routine", "Model"]) {
        await choose(page, [group]);
        await check(page, "long " + group);
      }
    }
    if (kind === "uneven") {
      // Missing numbers are said and never counted as nothing.
      await page.getByText("* 14 of 661 runs didn’t report").waitFor();
      assert(legend.includes("Unknown"));
      assert.equal(await page.locator(".usage-missing").count(), 3);
      await page.locator(".usage-tip").getByText("4 of 6 runs").waitFor();
      await choose(page, ["API cost"]);
      await page.getByText("* 12 of 18 API runs").waitFor();
    }
    await page.context().close();
  }
}

async function moments() {
  // The first moment of a period is a bar, because a line needs two.
  let page = await open("typical", { now: "2026-12-21T09:00:00-05:00" });
  assert.equal(await page.locator(".usage-plot rect").count(), 3);
  await shot(page, "first-day-dark-1220");
  await page.context().close();

  // A slow answer keeps the last one up, a late one is dropped and a lost one
  // can be asked for again.
  page = await open("typical", { slow: true });
  await page.getByText("Loading usage…").waitFor();
  const answer = async () => {
    await page.waitForFunction(() => mock.answer);
    await page.evaluate(() => {
      const go = mock.answer;
      mock.answer = undefined;
      go();
    });
  };
  await answer();
  await ready(page);
  const before_ = (await read(page)).total;
  await page.click_("Month");
  await page.locator('.usage[aria-busy="true"]').waitFor();
  assert.equal((await read(page)).total, before_);
  await answer();
  await ready(page);
  assert.notEqual((await read(page)).total, before_);
  await page.evaluate(() => (mock.broken = true));
  await page.click_("Day");
  await answer();
  await page.getByText("Couldn’t load usage.").waitFor();
  await page.evaluate(() => (mock.broken = mock.slow = false));
  await page.click_("Try again");
  await ready(page);
  // Bot settings has the same page.
  await page
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await page.click_("Bot settings");
  await page.locator('[data-page="Model"]').click();
  await page.click_("Usage");
  await page.click_("Manage ChatGPT usage in browser");
  await page.waitForFunction(() => mock.managed === "chatgpt");
  assert.equal(await page.locator(".usage-plot svg").count(), 1);
  if (shots) await page.screenshot({ path: shots + "/bot-dark-1220.png" });
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

// The Mac web view the app uses, in a window that is never put on screen.
async function webview() {
  const dir = mkdtempSync(tmpdir() + "/posse-usage-");
  let child;
  try {
    cpSync("dist", dir, { recursive: true });
    const state = { ...workspace(team), kind: "typical" };
    writeFileSync(
      dir + "/setup.js",
      `(${controllerSource})(${JSON.stringify({ state, workspaceKey: "mock" })});
       (${before})();
       window.problems = [];
       addEventListener("error", (e) => problems.push(e.message));
       window.until = async (find) => {
         for (let i = 0; i < 100; i++) {
           const found = find();
           if (found) return found;
           await new Promise((ok) => setTimeout(ok, 50));
         }
         throw Error("Never came: " + find);
       };`,
    );
    // From a file, scripts only run in place.
    const html = readFileSync(dir + "/index.html", "utf8");
    const script = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/);
    const code = readFileSync(dir + script[1], "utf8");
    writeFileSync(
      dir + "/index.html",
      html
        .replace(
          "<head>",
          () =>
            '<head><meta name="local-controller" content="3"><script src="setup.js"></script>',
        )
        .replace(script[0], "")
        .replace(/(href|src)="\//g, '$1="./')
        .replaceAll(" crossorigin", "")
        .replace(
          "</body>",
          () =>
            '<script type="module">' +
            code.replaceAll("</script", "<\\/script") +
            "</script></body>",
        ),
    );
    execFileSync("swiftc", ["lab/mail-editor.swift", "-o", dir + "/webview"], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    child = spawn(dir + "/webview", [dir + "/index.html"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const ask = async (command) => {
      child.stdin.write(JSON.stringify(command) + "\n");
      const { value, error } = JSON.parse((await lines.next()).value);
      if (error) throw Error(error);
      return value;
    };
    // The page may still be opening.
    for (let i = 0; ; i++)
      try {
        if (await ask({ js: "return !!window.until && !!document.body" }))
          break;
      } catch (e) {
        if (i > 50) throw e;
      }
    const seen = await ask({
      js: `
      (await until(() => document.querySelector('.account-link'))).click();
      (await until(() => [...document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent.trim() === 'Settings'))).click();
      (await until(() => [...document.querySelectorAll(".preferences nav button")].find((b) => b.textContent === "Usage"))).click();
      const svg = await until(() => document.querySelector(".usage-plot svg"));
      const plot = document.querySelector(".usage-plot");
      const box = plot.getBoundingClientRect();
      plot.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: box.left + box.width * 0.45, clientY: box.top + 60 }));
      await until(() => document.querySelector(".usage-tip"));
      for (const a of document.getAnimations()) try { a.finish() } catch { a.cancel() }
      const page = document.querySelector(".preference-page");
      return { problems, sideways: page.scrollWidth - page.clientWidth, off: svg.clientWidth - plot.clientWidth, lines: document.querySelectorAll(".usage-line").length, tall: [...document.querySelectorAll(".usage button, .usage select")].filter((b) => !b.closest(".usage-legend, .usage-tiles") && b.offsetHeight > 28).length };`,
    });
    assert.deepEqual(seen, {
      problems: [],
      sideways: 0,
      off: 0,
      lines: 3,
      tall: 0,
    });
    if (shots) await ask({ shot: shots + "/webkit.png" });
  } finally {
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}

const parts = {
  "wide dark": look(true, false),
  "narrow dark": look(true, true),
  "wide light": look(false, false),
  "narrow light": look(false, true),
  "first day, slow answers and bot settings": moments(),
  ...(process.platform === "darwin" && { "Mac web view": webview() }),
};
const results = await Promise.allSettled(Object.values(parts));
await browser.close();
Object.keys(parts).forEach((name, i) => {
  const { status, reason } = results[i];
  console.log(status === "fulfilled" ? "Passed" : "FAILED", name, reason ?? "");
});
if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
