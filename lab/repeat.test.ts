import assert from "node:assert/strict";
import test from "node:test";
import { repeat } from "../ui/repeat.ts";

// Stands in for the window, which can be hidden and come back.
function stage(t: { mock: typeof test.mock; after: (f: () => void) => void }) {
  const page = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { document: page });
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  t.after(() => Reflect.deleteProperty(globalThis, "document"));
  return {
    pass: (ms: number) => t.mock.timers.tick(ms),
    hide(hidden: boolean) {
      page.hidden = hidden;
      page.dispatchEvent(new Event("visibilitychange"));
    },
  };
}
const settled = () => new Promise<void>((done) => setImmediate(done));

test("a slow answer is waited for", async (t) => {
  const { pass } = stage(t as never);
  const answers: (() => void)[] = [];
  const stop = repeat(
    () => new Promise<void>((done) => answers.push(done)),
    750,
  );
  pass(750);
  pass(750);
  pass(750);
  assert.equal(answers.length, 1);
  answers[0]();
  await settled();
  pass(750);
  assert.equal(answers.length, 2);
  stop();
});

test("a lost look and one that never ends don't stop the next", async (t) => {
  const { pass } = stage(t as never);
  let asked = 0;
  const stop = repeat(() => {
    asked++;
    return new Promise(() => {});
  }, 1000);
  for (let i = 0; i < 10; i++) pass(1000);
  assert.equal(asked, 1);
  pass(1000);
  assert.equal(asked, 2);
  stop();
  for (let i = 0; i < 20; i++) pass(1000);
  assert.equal(asked, 2, "it goes on after it was stopped");
});

test("a hidden window slows down or rests, and looks when it is back", async (t) => {
  const { pass, hide } = stage(t as never);
  let slow = 0,
    rests = 0;
  const stops = [
    repeat(() => slow++, 1000, 5000),
    repeat(() => rests++, 1000, Infinity),
  ];
  hide(true);
  for (let i = 0; i < 10; i++) {
    pass(1000);
    await settled();
  }
  assert.deepEqual([slow, rests], [2, 0]);
  hide(false);
  assert.deepEqual([slow, rests], [3, 1]);
  for (const stop of stops) stop();
  hide(true);
  hide(false);
  assert.deepEqual([slow, rests], [3, 1], "it still listens");
});
