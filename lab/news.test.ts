import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { follow, report } from "../controller/news.ts";

const times = { settle: 5, rest: 5, patience: 2000 };
const timed = async (wait: Promise<void>) => {
  const at = performance.now();
  await wait;
  return performance.now() - at;
};

test("a window waits until its own chat has news", async () => {
  const chat = follow("a", times);
  chat.reading();
  const wait = timed(chat.news());
  report("b");
  await delay(40);
  report("a");
  const took = await wait;
  assert.ok(took >= 35 && took < 1000, "took " + took);
  chat.stop();
});

test("news that arrives while reading is not lost", async () => {
  const chat = follow("a", times);
  chat.reading();
  report("a");
  assert.ok((await timed(chat.news())) < 1000);
  // Reading starts again, so the same report doesn't count twice.
  chat.reading();
  const quiet = follow("a", { ...times, patience: 60 });
  quiet.reading();
  assert.ok((await timed(quiet.news())) >= 50);
  chat.stop();
  quiet.stop();
});

test("a missed report only delays reading", async () => {
  const chat = follow("a", { ...times, patience: 30 });
  chat.reading();
  const took = await timed(chat.news());
  assert.ok(took >= 25 && took < 1000, "took " + took);
  chat.stop();
});

test("a closed window stops waiting", async () => {
  const chat = follow("a", times);
  chat.reading();
  setTimeout(chat.wake, 10);
  assert.ok((await timed(chat.news())) < 1000);
  chat.stop();
});
