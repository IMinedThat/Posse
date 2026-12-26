import assert from "node:assert/strict";
import test from "node:test";
import {
  dragged,
  pressed,
  recalled,
  sizes,
  spoken,
  type List,
} from "../ui/bot-list-size.ts";
import { approach } from "../ui/motion.ts";

const names: List = { faces: false, hidden: false, width: 0 };

test("what was kept comes back, and nonsense doesn't", () => {
  assert.deepEqual(recalled(null, null, null), names);
  assert.deepEqual(recalled("true", null, "300"), {
    faces: true,
    hidden: false,
    width: 300,
  });
  assert.equal(recalled("false", "true", "0").hidden, true);
  for (const wrong of ["NaN", "-40", "Infinity", "wide", ""])
    assert.equal(recalled(null, null, wrong).width, 0, wrong);
  assert.equal(recalled(null, null, "9000").width, sizes.max);
  assert.equal(recalled(null, null, "12").width, sizes.min);
});

test("a drag snaps halfway between two shapes and keeps the width", () => {
  const wide = dragged(names, 321.4);
  assert.deepEqual(wide, { ...names, width: 321 });
  assert.equal(dragged(names, 9999).width, sizes.max);
  assert.equal(dragged(names, 150).width, sizes.min);
  const faces = dragged(wide, 147);
  assert.deepEqual(faces, { faces: true, hidden: false, width: 321 });
  const gone = dragged(faces, 43);
  assert.deepEqual(gone, { faces: true, hidden: true, width: 321 });
  // Pulled out again from the edge of the window.
  assert.deepEqual(dragged(gone, 60), faces);
  assert.deepEqual(dragged(gone, 260), { ...names, width: 260 });
  assert.equal(dragged(names, -30).hidden, true);
});

test("the keyboard reaches every shape and the way back", () => {
  let list = pressed(names, "ArrowRight", 280)!;
  assert.equal(list.width, 292);
  list = pressed(list, "ArrowLeft", 214)!;
  assert.equal(list.width, sizes.min);
  list = pressed(list, "ArrowLeft", sizes.min)!;
  assert.ok(list.faces && !list.hidden);
  list = pressed(list, "ArrowLeft", sizes.faces)!;
  assert.ok(list.hidden);
  assert.equal(pressed(list, "ArrowLeft", 0), list);
  list = pressed(list, "ArrowRight", 0)!;
  assert.ok(list.faces && !list.hidden);
  list = pressed(list, "ArrowRight", sizes.faces)!;
  assert.deepEqual(list, { ...names, width: sizes.min });
  assert.ok(pressed(list, "Enter", 208)!.faces);
  assert.deepEqual(pressed({ ...list, hidden: true }, "Home", 0), names);
  assert.equal(pressed(list, "End", 208)!.width, sizes.max);
  assert.equal(pressed(list, "a", 208), undefined);
});

test("the edge says in words what the list shows", () => {
  assert.equal(spoken(names, 280), "Names, 280 pixels wide");
  assert.equal(spoken({ ...names, faces: true }, 88), "Only faces");
  assert.equal(spoken({ ...names, faces: true, hidden: true }, 88), "Hidden");
});

test("a face turns gently, never overshoots, and drops no way with frames", () => {
  const go = (
    frames: number,
    seconds: number,
    from = { near: 0, speed: 0 },
    on = true,
  ) => {
    const way = [from];
    for (let i = 0; i < frames; i++)
      way.push(approach(way.at(-1)!, on, seconds / frames));
    return way;
  };
  const smooth = go(30, 1);
  for (let i = 1; i < smooth.length; i++)
    assert.ok(smooth[i].near > smooth[i - 1].near && smooth[i].near <= 1);
  // It starts slower than it goes in the middle.
  assert.ok(smooth[1].near < smooth[3].near - smooth[2].near + 0.05);
  assert.ok(smooth[1].near < 0.15);
  assert.ok(smooth[10].near > 0.9, "looks up within a third of a second");
  // The same moment, whether every frame came or only a few.
  for (const frames of [3, 7, 60])
    assert.ok(
      Math.abs(go(frames, 0.4).at(-1)!.near - go(12, 0.4).at(-1)!.near) < 1e-9,
    );
  // They leave halfway: no jump, and home before the drawing stops at 0.8 s.
  const half = go(4, 0.12).at(-1)!;
  const back = go(30, 1, half, false);
  assert.ok(Math.abs(back[1].near - half.near) < 0.12);
  assert.ok(Math.abs(back[24].near) < 0.005);
  assert.ok(back.every(({ near }) => near > -0.001 && near < 1));
});
