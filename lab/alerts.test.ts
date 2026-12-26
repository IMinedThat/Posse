import test from "node:test";
import assert from "node:assert/strict";
import { kindOf, shouldAlert, wording } from "../ui/alerts.ts";

test("a Mac notification only comes when it is wanted and useful", () => {
  const wanted = {
    on: true,
    pausedUntil: 0,
    focused: false,
    muted: false,
    now: 1000,
  };
  assert.ok(shouldAlert(wanted));
  for (const change of [
    { on: false },
    { focused: true },
    { muted: true },
    { pausedUntil: 2000 },
  ])
    assert.ok(!shouldAlert({ ...wanted, ...change }), JSON.stringify(change));
  assert.ok(shouldAlert({ ...wanted, pausedUntil: 900 }), "a pause ends");
});
test("it names the bot and what it needs, never what was said", () => {
  assert.equal(wording("AI Scout", kindOf("done")!), "AI Scout replied");
  assert.equal(
    wording("AI Scout", kindOf("review")!),
    "AI Scout needs your answer",
  );
  assert.equal(
    wording("AI Scout", kindOf("fileReview")!),
    "AI Scout needs your answer",
  );
  assert.equal(
    wording("AI Scout", kindOf("approval")!),
    "AI Scout needs your answer",
  );
  assert.equal(
    wording("AI Scout", kindOf("error")!),
    "AI Scout couldn’t finish",
  );
  // Somebody asked for a stop, and an unknown ending is never called a reply.
  for (const event of ["cancelled", "denied", "schedule", "something new"])
    assert.equal(kindOf(event), undefined, event);
  assert.equal(wording("A\nB\u202e  C", "reply"), "A B C replied");
  assert.ok(wording("x".repeat(400), "ask").length < 120);
});
