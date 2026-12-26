// npm run build && node lab/avatar-hover.mjs
// Pass --measure to collect the same numbers on a build that never settles.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const browser = await chromium.launch();
try {
  const session = await browser.newBrowserCDPSession();
  const cpu = async () => {
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    const total = {};
    for (const { type, cpuTime } of processInfo)
      total[type] = (total[type] ?? 0) + cpuTime;
    return total;
  };
  const page = await openPage(
    browser,
    workspace([
      bot("main", "Chief"),
      bot("helper", "Helper", { avatar: 26 }),
      bot("scout", "Scout", { avatar: 1 }),
    ]),
    {
      before: () => {
        let frames = 0,
          mutations = 0;
        const request = window.requestAnimationFrame;
        window.requestAnimationFrame = (fn) =>
          request((time) => {
            frames++;
            fn(window.slowPlayback ? time / 3 : time);
          });
        new MutationObserver((records) => {
          for (const change of records)
            if (change.target.closest?.(".face")) mutations++;
        }).observe(document, {
          subtree: true,
          attributes: true,
          childList: true,
        });
        window.sample = () => {
          const result = { frames, mutations };
          frames = mutations = 0;
          return result;
        };
      },
    },
  );
  const row = page.locator('[data-placement="helper"]');
  const face = row.locator(".face");
  await page.locator(".composer").waitFor();
  // Report process CPU as percentages of one core. Assert on work, since
  // unrelated browser activity and the machine affect the CPU numbers.
  async function sample(label) {
    await page.waitForTimeout(1250);
    await page.evaluate(() => window.sample());
    const before = await cpu();
    const start = performance.now();
    await page.waitForTimeout(1800);
    const after = await cpu();
    const seconds = (performance.now() - start) / 1000;
    const percent = (key) =>
      +(((after[key] - before[key]) * 100) / seconds).toFixed(2);
    const work = await page.evaluate(() => window.sample());
    console.log(label, {
      ...work,
      renderer: percent("renderer"),
      gpu: percent("GPU"),
    });
    if (!process.argv.includes("--measure")) {
      assert.equal(work.mutations, 0, label + " keeps drawing");
      assert.ok(work.frames < 5, label + " keeps requesting frames");
    }
  }
  // Inspect the projected eyes in the SVG, including the attentive expression.
  async function gaze() {
    const { watching, tilt, eyes } = await face.evaluate((el) => ({
      watching: el.hasAttribute("data-look"),
      tilt: el.style.getPropertyValue("--tilt"),
      eyes: Array.from(el.querySelectorAll('mask path[fill="#000"]'), (eye) => {
        const { a, e, f } = eye.transform.baseVal.getItem(0).matrix;
        return { scaleX: a, x: e, y: f, height: eye.getBBox().height };
      }),
    }));
    assert.ok(watching);
    assert.equal(tilt, "0deg");
    assert.equal(eyes.length, 2);
    for (const eye of eyes) assert.equal(eye.height, 52);
    return {
      x: (eyes[0].x + eyes[1].x) / 2,
      y: (eyes[0].y + eyes[1].y) / 2,
      // The farther eye turns edge-on, even where the outline limits travel.
      turn: eyes[0].scaleX - eyes[1].scaleX,
    };
  }

  await sample("rest");
  await row.hover();
  await sample("hover");
  const right = await gaze();
  assert.ok(right.turn > 0.3);
  await sample("late hover");
  if (!process.argv.includes("--measure"))
    assert.deepEqual(await gaze(), right);

  const { x, y, width, height } = await face.boundingBox();
  await page.mouse.move(x + width * 0.15, y + height * 0.8);
  await page.waitForTimeout(1000);
  const left = await gaze();
  assert.ok(left.x < right.x - 10 && left.y > right.y + 5);
  assert.ok(left.turn < -0.2);
  await page.keyboard.press("Shift");
  await row.focus();
  await sample("keyboard focus over pointer");
  const center = await gaze();
  assert.ok(Math.abs(center.turn) < 0.01 && center.y < left.y - 5);
  await row.blur();
  await page.waitForTimeout(1000);
  assert.ok(Math.abs((await gaze()).x - left.x) < 2);
  // The face moves under a stationary pointer without leaving the row.
  await face.evaluate((el) => {
    el.style.left = "-18px";
    window.dispatchEvent(new Event("resize"));
  });
  await page.waitForTimeout(1000);
  assert.ok((await gaze()).turn > 0.05);
  await page.mouse.move(900, 600);
  await sample("leave");
  assert.equal(await face.getAttribute("data-look"), null);
  // On re-entry the playback clock falls behind wall time. A fixed timeout
  // would stop the head partway through its turn.
  await page.evaluate(() => (window.slowPlayback = true));
  await row.hover();
  await page.waitForTimeout(3200);
  assert.ok(Math.abs((await gaze()).x - right.x) < 2);
  assert.deepEqual(page.problems, []);
} finally {
  await browser.close();
}
