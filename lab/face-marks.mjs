// How much of each character its working mark hides, wherever a face is shown.
//   npm run build && node --import tsx lab/face-marks.mjs [--measure] [--each]
// A character has to stay readable, so the mark may hide 6% of it at most
// and never comes near an eye. Measured from pixels, because every silhouette is different.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const measure = process.argv.includes("--measure");
const ids = [
  25, 26, 1, 2, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
  23, 24,
];
const browser = await chromium.launch();
const scale = 4;
// Share of the drawn face under the mark and its ring, and the least distance
// between the mark and an eye, in pixels of the page.
async function cover(page, face) {
  await face.scrollIntoViewIfNeeded();
  const place = await face.evaluate((node) => {
    const mark = node.querySelector(":scope > .signal");
    const box = (el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    const eyes = [
      ...node.querySelectorAll(
        'svg mask path[fill="#000"], .symbol-eyes rect, .work-eyes rect',
      ),
    ].map((eye) => {
      // Shapes inside a mask have no place of their own on the page.
      const { x, y, width, height } = eye.getBBox();
      const at = eye.getScreenCTM();
      const corners = [
        [x, y],
        [x + width, y],
        [x, y + height],
        [x + width, y + height],
      ].map(([x, y]) => new DOMPoint(x, y).matrixTransform(at));
      const xs = corners.map((c) => c.x),
        ys = corners.map((c) => c.y);
      return {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
    });
    return {
      face: box(node),
      mark: box(mark),
      shown: getComputedStyle(mark).opacity !== "0",
      eyes,
    };
  });
  const pad = 14;
  const clip = {
    x: Math.max(0, place.face.x - pad),
    y: Math.max(0, place.face.y - pad),
    width: place.face.width + 2 * pad,
    height: place.face.height + 2 * pad,
  };
  // The face alone, on a color it never has.
  const alone = await page.addStyleTag({
    content:
      "*{animation:none!important;transition:none!important}" +
      "body *{visibility:hidden!important}" +
      "main,aside,header,section{background:#0f0!important}html,body{background:#0f0!important}" +
      "[data-measured]>svg,[data-measured]>svg *{visibility:visible!important}" +
      ".row,.chief,.chat-name{background:none!important}",
  });
  await face.evaluate((node) => (node.dataset.measured = ""));
  const image = (await page.screenshot({ clip })).toString("base64");
  await face.evaluate((node) => delete node.dataset.measured);
  await alone.evaluate((node) => node.remove());
  const ring = 2;
  const rect = {
    left: (place.mark.x - ring - clip.x) * scale,
    top: (place.mark.y - ring - clip.y) * scale,
    right: (place.mark.x + place.mark.width + ring - clip.x) * scale,
    bottom: (place.mark.y + place.mark.height + ring - clip.y) * scale,
  };
  const share = await page.evaluate(
    async ([data, r]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const draw = canvas.getContext("2d");
      draw.drawImage(bitmap, 0, 0);
      const { data: px } = draw.getImageData(0, 0, bitmap.width, bitmap.height);
      let all = 0,
        under = 0;
      for (let y = 0; y < bitmap.height; y++)
        for (let x = 0; x < bitmap.width; x++) {
          const i = 4 * (y * bitmap.width + x);
          if (px[i] < 40 && px[i + 1] > 215 && px[i + 2] < 40) continue;
          all++;
          if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) under++;
        }
      return all ? under / all : -1;
    },
    [image, rect],
  );
  const { mark } = place;
  const near = Math.min(
    ...place.eyes.map((e) =>
      Math.hypot(
        Math.max(0, mark.x - (e.x + e.width), e.x - (mark.x + mark.width)),
        Math.max(0, mark.y - (e.y + e.height), e.y - (mark.y + mark.height)),
      ),
    ),
  );
  return { share, near, ...place };
}
const results = {};
async function look(width, still) {
  const bots = [
    bot("main", "Chief", { avatar: 26 }),
    ...ids.map((id) =>
      bot("b" + id, "Shape " + id, { avatar: id, color: "#c04cff" }),
    ),
  ];
  const state = workspace(bots);
  state.counts.current = Object.fromEntries(bots.map((b) => [b.id, "running"]));
  state.counts.doing = Object.fromEntries(bots.map((b) => [b.id, "Thinking"]));
  state.counts.activeRuns = Object.fromEntries(
    bots.map((b) => [b.id, "r" + b.id]),
  );
  for (const b of bots)
    state.events[b.id] = [
      { seq: 5, kind: "user", run: "r" + b.id, value: "Think about 3 things" },
    ];
  const page = await openPage(browser, state, {
    width,
    height: 900,
    still,
    scale,
  });
  await page.locator(".composer").waitFor();
  const note = (place, id, r) =>
    ((results[`${place} ${width}${still ? " still" : ""}`] ??= {})[id] = r);
  const list = async () => {
    if (width < 640)
      await page.getByRole("button", { name: "Bots", exact: true }).click();
  };
  await list();
  await page.waitForTimeout(500);
  for (const id of ids)
    note(
      "list",
      id,
      await cover(page, page.locator(`.row[title="Shape ${id}"] .face`)),
    );
  note("main bot", 26, await cover(page, page.locator(".chief .face")));
  for (const id of ids) {
    await page.locator(`.row[title="Shape ${id}"]`).click();
    await page.locator(".turn").first().waitFor();
    await page.waitForTimeout(120);
    note("header", id, await cover(page, page.locator(".chat-name .face")));
    if (width > 640)
      note("details", id, await cover(page, page.locator(".profile-id .face")));
    await list();
  }
  assert.deepEqual(page.problems, []);
  await page.context().close();
}
try {
  await Promise.all([look(1220, true), look(1220, false), look(390, true)]);
} finally {
  await browser.close();
}
let bad = 0;
for (const [place, faces] of Object.entries(results)) {
  const shown = Object.entries(faces).filter(([, r]) => r.shown);
  if (!shown.length) {
    console.log(place, "shows its state by moving, without a mark");
    continue;
  }
  const worst = shown.toSorted((a, b) => b[1].share - a[1].share)[0];
  const closest = shown.toSorted((a, b) => a[1].near - b[1].near)[0];
  console.log(
    place.padEnd(20),
    shown.length + " faces, at most",
    (worst[1].share * 100).toFixed(1) + "% hidden (" + worst[0] + "),",
    "nearest eye",
    closest[1].near.toFixed(1) + " px (" + closest[0] + ")",
    "circle " + ((faces[25]?.share ?? 0) * 100).toFixed(1) + "%",
    "droplet " + ((faces[26]?.share ?? 0) * 100).toFixed(1) + "%",
  );
  if (process.argv.includes("--each"))
    console.log(
      "  " +
        shown
          .toSorted((a, b) => b[1].share - a[1].share)
          .map(([id, r]) => id + " " + (r.share * 100).toFixed(1))
          .join(", "),
    );
  for (const [id, r] of shown)
    if (!(
      r.share >= 0 &&
      r.share <= 0.06 &&
      Number.isFinite(r.near) &&
      r.near >= 2
    )) {
      bad++;
      if (!measure) console.log("  shape", id, r.share.toFixed(3), r.near);
    }
}
console.log(bad + " too close");
if (!measure) assert.equal(bad, 0);
