import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { build } from "vite";
import { checkPortrait } from "./portrait-check.mjs";
const result = await build({
  configFile: false,
  logLevel: "error",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: "lab/portrait-fixture.tsx",
      name: "PortraitTest",
      formats: ["iife"],
    },
  },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1250, height: 480 },
  });
  // Give storage a disposable origin. Intercept every request locally.
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
  );
  await page.goto("http://portrait.invalid/");
  await page.addStyleTag({
    content:
      readFileSync("ui/desktop.css", "utf8") +
      "\n.face,.face svg{display:inline-block;width:96px;height:96px} #root{padding:60px} .palette button{min-width:24px;min-height:24px}",
  });
  await page.addScriptTag({
    content: result[0].output.find((x) => x.type === "chunk").code,
  });
  const hex = page.getByLabel("Hex color");
  await hex.waitFor({ timeout: 5000 });
  // Compare rendered eye centers with the circle, including the head tilt.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".face[data-still]").first().waitFor();
  const flat = [
    "capsule",
    "hexagon",
    "square",
    "diamond",
    "pentagon",
    "jellyfish",
  ];
  const ids = flat.map((_, i) => "#shape-" + (19 + i) + " .face");
  assert.equal(await page.locator(ids.join(",")).count(), 6);
  const [circle, ...portraits] = await page
    .locator(".face")
    .evaluateAll((faces) =>
      faces.map((face) => {
        const [left, right] = [
          ...face.querySelectorAll('mask path[fill="#000"], .symbol-eyes rect'),
        ].map((eye) => {
          const { x, y, width, height } = eye.getBBox();
          return new DOMPoint(x + width / 2, y + height / 2).matrixTransform(
            eye.getScreenCTM(),
          );
        });
        const box = face.getBoundingClientRect();
        const dx = right.x - left.x,
          dy = right.y - left.y;
        return {
          angle: Math.atan2(dy, dx),
          legacy: Number(face.parentElement.id.slice(6)) < 10,
          spacing: Math.hypot(dx, dy) / box.width,
          offset: (left.x + right.x) / 2 - box.left - box.width / 2,
        };
      }),
    );
  for (const symbol of portraits) {
    assert(Math.abs(symbol.angle - circle.angle) < 0.02, "same resting tilt");
    assert(symbol.offset > 2, "looks right at rest");
    assert(
      symbol.spacing > (symbol.legacy ? 0.1 : 0.14) && symbol.spacing < 0.22,
      "eyes fit the face",
    );
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const [color, eyes] of [
    ["#0000ff", "#fff"],
    ["#00ff00", "#000"],
    ["#ffffff", "#000"],
    ["#000000", "#fff"],
  ]) {
    await hex.fill(color);
    await page.waitForFunction(
      (c) =>
        document
          .querySelector("#shape-25 svg [mask] rect")
          ?.getAttribute("fill") === c,
      color,
      { timeout: 3000 },
    );
    const rendered = await page
      .locator(".face svg")
      .evaluateAll((svgs) =>
        svgs.map((svg) =>
          (
            svg.querySelector(".symbol-eyes g") ??
            svg.querySelector("g[opacity] > path")
          )?.getAttribute("fill"),
        ),
      );
    const expected = Array(rendered.length).fill(eyes);
    // Only the screen puts contrasting glass between the tint and the eyes.
    const screen = await page
      .locator(".face svg")
      .evaluateAll((svgs) =>
        svgs.findIndex((svg) => svg.querySelector("[data-glass]")),
      );
    expected[screen] = eyes === "#000" ? "#fff" : "#000";
    assert.equal(await page.locator("[data-glass]").getAttribute("fill"), eyes);
    assert.deepEqual(rendered, expected);
  }
  await page.getByLabel("Recent #00ff00").click();
  assert.equal(await hex.inputValue(), "#00ff00");
  await page.getByText("Reset", { exact: true }).click();
  assert.equal(await hex.inputValue(), "");
  await checkPortrait(page, "#shape-25 .face");
  await checkPortrait(page, "#shape-11 .face");
  const count = await page.locator(".face").count();
  await checkPortrait(page, "#shape-18 .face");
  await checkPortrait(page, "#shape-24 .face");
  await checkMotion(page);
  await checkPicker(page, count, flat);
  console.log(
    count +
      " avatar shapes, custom contrast, recent colors, reset, pointer tracking, reduced motion and interruptions passed",
  );
} finally {
  await browser.close();
}

async function checkMotion(page) {
  const show = async (props) => {
    await page.evaluate((state) => window.show(state), props);
    await page.waitForFunction(
      () => document.querySelectorAll("#root button .face").length === 10,
    );
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  };
  await show({});
  const face = page.locator("#shape-17 .face");
  await page.mouse.move(1, 1);
  await page.keyboard.press("Tab");
  await page.waitForSelector("button:focus-visible .face[data-look]");
  await page.evaluate(() => document.activeElement.blur());
  await show({ fresh: true });
  assert.equal(await page.locator('[data-gesture="turn"]').count(), 10);
  await show({ thinking: true, signal: "working" });
  await page.waitForTimeout(560);
  assert.equal(await page.locator("[data-gesture]").count(), 0);
  assert.equal(await page.locator(".thought circle").count(), 9);
  assert.equal(
    await face
      .locator(".thought")
      .evaluate((el) => getComputedStyle(el).opacity),
    "1",
  );
  await show({ signal: "working", feeling: "writing", run: "one" });
  await page.waitForFunction(() =>
    document
      .querySelector("#shape-17 .face")
      .style.getPropertyValue("--task-x"),
  );
  await show({ succeeded: true, unread: true, run: "one" });
  assert.equal(await page.locator("[data-cheer]").count(), 10);
  await show({ signal: "review", feeling: "stuck" });
  assert.equal(await page.locator("[data-gesture], .lids").count(), 0);
  await show({ feeling: "talking" });
  await page.waitForFunction(() =>
    document
      .querySelector("#shape-17 .face")
      .style.getPropertyValue("--task-tilt"),
  );
  await show({ feeling: "listening" });
  assert.equal(
    await face.evaluate((el) =>
      el
        .getAnimations({ subtree: true })
        .some((a) => a.animationName === "talk"),
    ),
    false,
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await show({ thinking: true, signal: "working" });
  await page.waitForSelector(".face[data-still]");
  // A turn that had already begun may end. Nothing new may start after it.
  const moving = () => page.evaluate(() => document.getAnimations().length);
  await page.waitForFunction(() => !document.getAnimations().length, null, {
    timeout: 1000,
  });
  for (const state of [
    { feeling: "talking" },
    { signal: "review", feeling: "stuck" },
    { fresh: true },
    { succeeded: true, unread: true, run: "two" },
    { thinking: true, signal: "working" },
  ]) {
    await show(state);
    assert.equal(await moving(), 0, JSON.stringify(state));
  }
  await show({});
  assert.equal(
    await page
      .locator("[data-look], [data-gesture], .face[style*='--task-']")
      .count(),
    0,
  );
}

// Check the actual Mac picker in both catalogs, including the saved ID.
async function checkPicker(page, count, flat) {
  await page.evaluate(() => {
    document.querySelector("style").remove();
    window.picker();
  });
  await page.addStyleTag({
    content:
      readFileSync("ui/style.css", "utf8") +
      readFileSync("ui/window.css", "utf8") +
      readFileSync("ui/desktop.css", "utf8"),
  });
  const buttons = page.locator(".portraits button");
  await buttons.first().waitFor();
  assert.equal(await buttons.count(), count);
  assert.ok([20, 23].includes(count));
  // One way of writing them, whichever drawing they come from.
  for (const label of await buttons.evaluateAll((els) =>
    els.map((el) => el.getAttribute("aria-label")),
  ))
    assert.match(label, /^[A-Z][a-z]+ avatar$/);
  const titled = (name) => name[0].toUpperCase() + name.slice(1) + " avatar";
  const selected = async (id, round, name) => {
    await page.evaluate(([id, round]) => window.picker(id, round), [id, round]);
    const button = page.locator('.portraits [aria-pressed="true"]');
    await page.waitForFunction(
      ([id, name]) =>
        document.querySelector("output")?.textContent === String(id) &&
        document
          .querySelector('.portraits [aria-pressed="true"]')
          ?.getAttribute("aria-label") === name,
      [id, titled(name)],
      { timeout: 2000 },
    );
    assert.equal(await button.count(), 1);
    assert.equal(
      await page.locator(".hero-portrait .face[data-mono]").count(),
      name === "circle" ? 1 : 0,
    );
    assert.equal(
      await page.locator(".hero-portrait svg [mask] rect").getAttribute("fill"),
      name === "circle" ? "#fafafa" : "#ff792f",
    );
  };
  for (const round of [true, false]) {
    await selected(0, round, round ? "circle" : "droplet");
    for (const [id, name] of [
      [25, "circle"],
      [26, "droplet"],
    ]) {
      await page
        .getByRole("button", { name: titled(name), exact: true })
        .click();
      assert.equal(await page.locator("output").textContent(), String(id));
      await selected(id, !round, name);
    }
  }
  assert.equal(
    await buttons.evaluateAll(
      (els) => new Set(els.map((el) => el.offsetTop)).size,
    ),
    3,
  );
  for (const [i, shape] of flat.entries()) {
    const button = page.getByRole("button", {
      name: titled(shape),
      exact: true,
    });
    await button.click({ timeout: 2500 });
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("output").textContent(), String(i + 19));
  }
}
