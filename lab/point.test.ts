import assert from "node:assert/strict";
import { test } from "node:test";
import { fileName, nameOf } from "../ui/point-context.tsx";
import { beside, goes, tagged } from "../ui/point-place.ts";
import {
  cut,
  everything,
  grip,
  isArea,
  marked,
  nudge,
  pulled,
  wording,
  type Area,
  type Mark,
} from "../ui/point.ts";

const large = { w: 1512, h: 982 };
const room = { w: 1000, h: 700 },
  picture = { x: 50, y: 0, w: 900, h: 600 },
  box = { w: 400, h: 96 };
const apart = (mark: Mark) => {
  const at = beside(mark, picture, box, room);
  assert.ok(at.x >= 0 && at.x + box.w <= room.w, JSON.stringify(at));
  assert.ok(at.y >= 0 && at.y + box.h <= room.h, JSON.stringify(at));
  const size = "w" in mark ? mark : { w: 0, h: 0 };
  const left = picture.x + mark.x * picture.w,
    top = picture.y + mark.y * picture.h;
  const free =
    at.x >= left + size.w * picture.w ||
    at.x + box.w <= left ||
    at.y >= top + size.h * picture.h ||
    at.y + box.h <= top;
  return { ...at, free };
};
test("the question never covers what it is about", () => {
  for (let x = 0; x <= 1; x += 0.1)
    for (let y = 0; y <= 1; y += 0.1) {
      const at = apart({ x, y });
      assert.ok(at.free && at.side !== "bottom", `${x} ${y}`);
      const area = apart({ x: x * 0.7, y: y * 0.7, w: 0.3, h: 0.3 });
      assert.ok(area.free && area.side !== "bottom", `area ${x} ${y}`);
    }
});
test("without a mark or without room it stays at the bottom", () => {
  assert.deepEqual(beside(undefined, picture, box, room), {
    x: 300,
    y: 604,
    side: "bottom",
  });
  assert.equal(
    beside(everything, picture, box, { w: 1000, h: 610 }).side,
    "bottom",
  );
  // A box larger than its space starts at the edge.
  assert.deepEqual(
    beside({ x: 0.5, y: 0.5 }, picture, { w: 1200, h: 900 }, room),
    { x: 0, y: 0, side: "bottom" },
  );
});
test("the bright part is exactly what is cut out", () => {
  for (const mark of [
    { x: 0, y: 0 },
    { x: 0.5, y: 0.5 },
    { x: 1, y: 1 },
    marked({ x: 0.113, y: 0.207 }, { x: 0.531, y: 0.777 }, large),
  ]) {
    const part = cut(mark, 1024, 680),
      bright = goes(mark, 1024, 680);
    assert.equal(Math.round(bright.x * 1024), part.x);
    assert.equal(Math.round(bright.y * 680), part.y);
    assert.equal(Math.round(bright.w * 1024), part.w);
    assert.equal(Math.round(bright.h * 680), part.h);
    assert.ok(bright.x + bright.w <= 1 && bright.y + bright.h <= 1);
  }
  assert.deepEqual(goes({ x: 0.2, y: 0.2 }, 1024, 680, true), everything);
  assert.deepEqual(goes({ x: 0.2, y: 0.2 }, 0, 0), everything);
});
test("only a mark that can be seen is named", () => {
  assert.match(
    wording("", { x: 0.1, y: 0.1 }, false),
    /^What is this\?.*ring/s,
  );
  assert.equal(wording("Why?", { x: 0, y: 0, w: 0.5, h: 1 }, false), "Why?");
  assert.match(wording("Why?", { x: 0, y: 0, w: 0.5, h: 1 }, true), /frame/);
});

// A whole screen, with a menu bar, a Dock on the left and something on top.
const mac = { x: 0, y: 0, w: 1512, h: 982 },
  free = { top: 54, right: 16, bottom: 16, left: 96 };
test("near the edges of a screen all of the question can be seen", () => {
  const axis = Array.from({ length: 21 }, (_, i) => i / 20);
  for (const x of axis)
    for (const y of axis)
      for (const h of [120, 460]) {
        const at = beside({ x, y }, mac, { w: 440, h }, large, { edges: free });
        assert.ok(at.x >= 96 && at.x + 440 <= 1512 - 16, `${x} ${y}`);
        assert.ok(at.y >= 54 && at.y + h <= 982 - 16, `${x} ${y}`);
        const [px, py] = [x * 1512, y * 982];
        assert.ok(
          px <= at.x || px >= at.x + 440 || py <= at.y || py >= at.y + h,
          `${x} ${y} is covered`,
        );
      }
});
test("a growing answer stays on its side, and a large mark is covered least", () => {
  const mark = { x: 0.5, y: 0.55 };
  const place = (h: number, before?: "above") =>
    beside(mark, mac, { w: 440, h }, large, { edges: free, before }).side;
  assert.equal(place(120), "below");
  assert.equal(place(120, "above"), "above");
  // It moves only when it no longer fits.
  assert.equal(place(440, "above"), "above");
  assert.notEqual(place(560, "above"), "above");
  // Most of the screen is marked, and what is free is on the right.
  const at = beside(
    { x: 0, y: 0, w: 0.8, h: 1 },
    mac,
    { w: 440, h: 300 },
    large,
  );
  assert.equal(at.side, "right");
  assert.equal(at.x + 440, 1512);
});
test("the name of a thing stays on the screen", () => {
  const tag = { w: 300, h: 50 };
  const at = (x: number, y: number, w: number, h: number) =>
    tagged({ x, y, w, h }, tag, large, free);
  assert.deepEqual(at(400, 400, 200, 40), { x: 400, y: 344 });
  // Below when the menu bar is in the way, inside when nothing else is left.
  assert.deepEqual(at(400, 60, 200, 40), { x: 400, y: 106 });
  assert.deepEqual(at(0, 0, 1512, 982), { x: 102, y: 60 });
  assert.equal(at(1500, 400, 12, 40).x, 1512 - 16 - 6 - 300);
});
const px = (area: Mark) => {
  assert.ok(isArea(area));
  return [area.x * 1512, area.y * 982, area.w * 1512, area.h * 982].map((v) =>
    Math.round(v),
  );
};
const on = (x: number, y: number) => ({ x: x / 1512, y: y / 982 });
test("a drag takes exactly what was drawn, however small", () => {
  // A small button, also drawn backwards.
  assert.deepEqual(
    px(marked(on(100, 100), on(118, 112), large)),
    [100, 100, 18, 12],
  );
  assert.deepEqual(
    px(marked(on(118, 112), on(100, 100), large)),
    [100, 100, 18, 12],
  );
  // A shaking press is a press.
  assert.deepEqual(marked(on(100, 100), on(103, 98), large), on(100, 100));
  // A line under some words becomes a strip around it, inside the screen.
  assert.deepEqual(
    px(marked(on(100, 300), on(500, 302), large)),
    [100, 289, 400, 24],
  );
  assert.deepEqual(
    px(marked(on(100, 981), on(500, 981), large)),
    [100, 958, 400, 24],
  );
});
test("an area is corrected at its edges", () => {
  const area = marked(on(100, 100), on(300, 200), large) as Area;
  const at = (x: number, y: number) => grip(area, on(x, y), large);
  assert.deepEqual(at(104, 150), { x: -1, y: 0 });
  assert.deepEqual(at(306, 207), { x: 1, y: 1 });
  assert.equal(at(200, 150), undefined);
  assert.equal(at(330, 150), undefined);
  assert.equal(grip(on(1, 1), on(1, 1), large), undefined);
  assert.equal(grip(everything, on(1, 1), large), undefined);
  const to = (x: number, y: number, by: [-1 | 0 | 1, -1 | 0 | 1]) =>
    px(pulled(area, { x: by[0], y: by[1] }, on(300, 200), on(x, y), large));
  assert.deepEqual(to(320, 260, [1, 1]), [100, 100, 220, 160]);
  assert.deepEqual(to(320, 260, [1, 0]), [100, 100, 220, 100]);
  // Past the other side it turns around, and it never disappears.
  assert.deepEqual(to(60, 200, [1, 0]), [60, 100, 40, 100]);
  assert.deepEqual(to(100, 200, [1, 0])[2], 8);
  assert.deepEqual(to(5000, 200, [1, 0]), [100, 100, 1412, 100]);
});
test("the keys move by the same distance in every direction", () => {
  const at = on(500, 500);
  const move = (key: string, fine = false) => {
    const { x, y } = nudge(at, key, false, fine, large)!;
    return [Math.round(x * 1512) - 500, Math.round(y * 982) - 500];
  };
  assert.deepEqual(move("ArrowRight"), [24, 0]);
  assert.deepEqual(move("ArrowUp"), [0, -24]);
  assert.deepEqual(move("ArrowDown", true), [0, 2]);
  assert.deepEqual(
    px(nudge(at, "ArrowRight", true, false, large)!),
    [500, 500, 48, 24],
  );
});
test("a picked thing goes by the name it has on the screen", () => {
  const what = { app: "Calendar", label: "Lunch / dinner\u202e with Ana" };
  assert.equal(
    fileName(what, "image/png"),
    "Lunch dinner with Ana in Calendar.png",
  );
  assert.equal(
    fileName({ app: "Notes", label: "" }, "image/jpeg"),
    "Notes window.jpg",
  );
  assert.equal(nameOf({ app: "Notes", label: "Row" }), "“Row” in Notes");
  assert.ok(
    fileName({ app: "", label: "x".repeat(400) }, "image/png").length <= 160,
  );
});
