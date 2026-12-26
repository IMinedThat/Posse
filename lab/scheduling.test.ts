import assert from "node:assert/strict";
import test from "node:test";
import { nextWall, propose } from "../controller/actions.ts";
import { proposed } from "../controller/asking.ts";
import { when } from "../controller/when.ts";

const now = new Date("2027-01-05T05:00:00Z");
const request = { task: "Water the plants", time_zone: "UTC" };
const daily = [0, 1, 2, 3, 4, 5, 6];

test("model times must be complete 24-hour times, even on intervals", () => {
  for (const time of ["8:30 PM", "08:30:45", "8:30tomorrow"])
    for (const every_minutes of [undefined, 60])
      assert.throws(
        () => proposed({ ...request, time, every_minutes }, now),
        /08:30/,
      );
  assert.equal(
    proposed({ ...request, time: " 8:30 " }, now).wall,
    "2027-01-05T08:30",
  );
});

test("model intervals cannot discard weekday filters", () => {
  const hourly = { ...request, every_minutes: 60, time: "09:00" };
  for (const days of [["weekdays"], ["Monday", "Thursday"], ["weekends"]])
    assert.throws(() => proposed({ ...hourly, days }, now), /weekday filter/);
  assert.deepEqual(proposed({ ...hourly, days: ["daily"] }, now).days, daily);
  assert.equal(
    proposed({ ...request, every_minutes: 60 }, now).wall,
    "2027-01-05T06:00",
  );
});

test("relative delays round the target up before converting to local time", () => {
  for (const [instant, time] of [
    ["10:00:00", "10:02"],
    ["10:00:30", "10:02"],
    ["10:00:30.001", "10:03"],
    ["23:58:30", "00:00"],
  ]) {
    const result = when(
      "in 1.5 minutes UTC",
      new Date("2027-01-05T" + instant + "Z"),
    );
    assert.equal(result.time, time);
    assert.equal(result.start, time === "00:00" ? "2027-01-06" : "2027-01-05");
  }
  const spring = new Date("2027-03-28T00:58:00Z");
  assert.equal(
    when("in a minute and a half Europe/Paris", spring).time,
    "03:00",
  );
});

test("a start day preserves explicit recurrence and stays out of the task", () => {
  const plan = propose(
    "Remind me to water the plants every day starting tomorrow at 9 UTC",
    undefined,
    now,
  )!;
  assert.deepEqual(plan.days, daily);
  assert.equal(plan.prompt, "water the plants");
  assert.equal(nextWall(plan, now), "2027-01-06T09:00");
  assert.deepEqual(
    when("weekdays starting today at 9 UTC", now).days,
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    when("every Monday starting tomorrow at 9 UTC", now).days,
    [1],
  );
  assert.deepEqual(when("hourly starting tomorrow UTC", now).days, daily);
  for (const edit of ["once", "today", "tomorrow"])
    assert.deepEqual(when(edit, now, plan).days, []);
});
