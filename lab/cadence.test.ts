import assert from "node:assert/strict";
import { test } from "node:test";
import { cadence, outcome } from "../controller/cadence.ts";

test("A schedule reads as a cadence and a local clock time", () => {
  const wall = "2090-10-10T08:00";
  const plain = (s: string) => s.replace(/\s/g, " ");
  for (const [timing, expected] of [
    [{ days: [1, 2, 3, 4, 5] }, "Weekdays at 8:00 AM"],
    [{ days: [6, 0] }, "Weekends at 8:00 AM"],
    [{ days: [4, 1] }, "Mon, Thu at 8:00 AM"],
    [{ days: [0, 1, 2, 3, 4, 5, 6] }, "Every day at 8:00 AM"],
    [{ days: null, daily: true }, "Every day at 8:00 AM"],
    [{ days: [], daily: false }, "Tue, Oct 10, 2090 at 8:00 AM"],
    [{ minutes: 30, days: [0, 1, 2, 3, 4, 5, 6] }, "Every 30 minutes"],
    [{ minutes: 60 }, "Every hour"],
    [{ minutes: 180 }, "Every 3 hours"],
  ] as const)
    assert.equal(
      plain(
        cadence({
          wall,
          ...timing,
          days: "days" in timing && timing.days ? [...timing.days] : undefined,
        }),
      ),
      expected,
    );
});

test("A recorded change reads as what was stored", () => {
  const base = { name: "Notes", wall: "2090-10-11T08:00", daily: true };
  const read = (change: object) =>
    outcome(JSON.stringify({ ...base, ...change })).replace(/\u202f/g, " ");
  const days = [1, 2, 3, 4, 5];
  assert.equal(read({ op: "added", days }), "Scheduled · Weekdays at 8:00 AM");
  assert.equal(read({ op: "moved" }), "Notes moved to Every day at 8:00 AM");
  assert.equal(read({ op: "paused" }), "Notes paused");
  assert.equal(read({ op: "undone" }), "Schedule change undone");
  assert.equal(
    read({ op: "skipped", skipped: "2090-10-12" }),
    "Notes skips Thu, Oct 12, 2090",
  );
  assert.equal(
    read({ op: "skipped", skipped: "2090-10-12T08:30", minutes: 30 }),
    "Notes skips Thu, Oct 12, 2090 at 8:30 AM",
  );
  // A newer controller may record something this window doesn't know.
  assert.equal(read({ op: "toString" }), "Notes updated");
  assert.equal(outcome("{"), "Schedule updated");
});
