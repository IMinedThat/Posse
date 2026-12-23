import assert from "node:assert/strict";

// Sample the actual SVG eye masks in viewport pixels, not component props.
// Normalizing against the wrapper avoids false positives from a moving pane.
export async function checkPortrait(page, selector, out) {
  const face = page.locator(selector).first();
  await face.scrollIntoViewIfNeeded();
  const box = await face.boundingBox();
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const gaze = async (x, y, label) => {
    await page.mouse.move(Math.max(2, cx + x), Math.max(2, cy + y), {
      steps: 5,
    });
    await page.waitForTimeout(540);
    const center = await face.evaluate((node) => {
      const eyes = [
        ...node.querySelectorAll(
          'svg mask path[fill="#000"], .symbol-eyes rect',
        ),
      ];
      const rect = node.getBoundingClientRect();
      if (eyes.length !== 2) throw Error("Expected two eyes: " + eyes.length);
      const positions = eyes.map((eye) => {
        const size = eye.getBBox(),
          matrix = eye.getScreenCTM();
        const point = new DOMPoint(
          size.x + size.width / 2,
          size.y + size.height / 2,
        ).matrixTransform(matrix);
        return [point.x - rect.x, point.y - rect.y];
      });
      return positions[0].map((v, i) => (v + positions[1][i]) / 2);
    });
    if (out && label)
      await face.screenshot({ path: out + "/eyes-" + label + ".png" });
    return center;
  };
  const extent = box.width * 0.34;
  const left = await gaze(-extent, 0, "left"),
    right = await gaze(extent, 0, "right");
  const above = await gaze(0, -box.height * 0.34, "up"),
    below = await gaze(0, box.height * 0.34, "down");
  // A face looks up from anywhere on its row or title, and rests beyond it.
  const edge = await face.evaluate(
    (node) => (node.closest("button") ?? node).getBoundingClientRect().right,
  );
  const away = await gaze(edge - cx + 12, 0),
    other = await gaze(edge - cx + 90, 0);
  assert(
    Math.abs(away[0] - other[0]) < box.width * 0.04,
    "rests outside its row",
  );
  assert(
    Math.abs(away[1] - below[1]) > box.height * 0.05,
    "looks up while at rest",
  );
  console.log(selector, { left, right, above, below });
  assert(right[0] - left[0] > box.width * 0.08, "eyes follow horizontally");
  assert(below[1] - above[1] > box.height * 0.05, "eyes follow vertically");
  await page.evaluate(() =>
    document.dispatchEvent(new PointerEvent("pointerleave")),
  );
  await page.waitForTimeout(700);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(120);
  const still = await face.innerHTML();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(320);
  assert.equal(
    (await face.innerHTML()) === still,
    true,
    "reduced motion is static",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

// Keep the real pointer position visible in the optional screen recording.
// This marker exists only on the disposable test page.
export async function recordGaze(page, out) {
  const box = await page.locator(".profile-id .face").boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const clip = { x: Math.round(x - 146), y: 0, width: 288, height: 240 };
  await page.evaluate(() => {
    const marker = document.createElement("div");
    marker.id = "pointer-marker";
    marker.style.cssText =
      "position:fixed;top:0;left:0;z-index:1000;pointer-events:none;width:12px;height:12px;border-radius:50%;background:#60acf8;box-shadow:0 0 0 4px #60acf833";
    document.body.append(marker);
  });
  const dir = out + "/frames";
  const { mkdirSync } = await import("node:fs");
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 80; i++) {
    const angle = (i * Math.PI) / 40;
    const px = x + box.width * 0.35 * Math.cos(angle),
      py = y + box.height * 0.35 * Math.sin(angle);
    await page.mouse.move(px, py);
    await page
      .locator("#pointer-marker")
      .evaluate(
        (el, [x, y]) =>
          (el.style.transform =
            "translate(" + (x - 6) + "px," + (y - 6) + "px)"),
        [px, py],
      );
    await page.screenshot({
      clip,
      path: dir + "/" + String(i).padStart(3, "0") + ".png",
    });
  }
  await page.locator("#pointer-marker").evaluate((el) => el.remove());
}

// Compare idle vs pointer movement in the same window. Measure render cadence,
// not model speed, and ensure the message DOM isn't being replaced on movement.
export async function sampleMotion(page, sweep) {
  const result = await page.evaluate(async (move) => {
    const thread = document.querySelector(".direct article");
    const first = thread.querySelector(".turn");
    const frames = [];
    let prior;
    for (let i = 0; i < 62; i++) {
      const now = await new Promise((resolve) =>
        requestAnimationFrame(resolve),
      );
      if (prior) frames.push(now - prior);
      prior = now;
      if (move)
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            clientX: 90 + Math.sin(i / 8) * 60,
            clientY: 100 + i * 11,
            pointerType: "mouse",
          }),
        );
    }
    frames.sort((a, b) => a - b);
    return {
      avatars: document.querySelectorAll(".face svg").length,
      medianMs: +frames[30].toFixed(1),
      p95Ms: +frames[57].toFixed(1),
      stable: first === thread.querySelector(".turn") && thread.isConnected,
    };
  }, sweep);
  console.log(sweep ? "Pointer sweep" : "Idle", result);
  assert(result.stable);
}
