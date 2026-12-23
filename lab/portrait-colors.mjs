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
  const [circle, ...symbols] = await page
    .locator("#shape-0 .face, .face[data-symbol]")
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
          spacing: Math.hypot(dx, dy) / box.width,
          offset: (left.x + right.x) / 2 - box.left - box.width / 2,
        };
      }),
    );
  for (const symbol of symbols) {
    assert(Math.abs(symbol.angle - circle.angle) < 0.02, "same resting tilt");
    assert(symbol.offset > 2, "looks right at rest");
    assert(symbol.spacing > 0.14 && symbol.spacing < 0.22, "eyes fit the face");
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
          .querySelector("#shape-0 svg [mask] rect")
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
  await checkPortrait(page, "#shape-0 .face");
  await checkPortrait(page, "#shape-11 .face");
  console.log(
    (await page.locator(".face").count()) +
      " avatar shapes, custom contrast, recent colors, reset, pointer tracking and reduced motion passed",
  );
} finally {
  await browser.close();
}
