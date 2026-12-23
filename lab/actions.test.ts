import test from "node:test";
import assert from "node:assert/strict";
import { propose, nextWall, createSpecialist } from "../controller/actions.ts";
import { route } from "../controller/router.ts";
test("Clarify a routine, retain its task, and respect exceptions", () => {
  const initial = propose("Hey, set up a routine.");
  assert.equal(initial?.prompt, "");
  const p = propose(
    "Every weekday except Friday at 8 am, summarize yesterday.",
    initial,
  )!;
  assert.deepEqual(p, {
    prompt: "summarize yesterday",
    time: "08:00",
    days: [1, 2, 3, 4],
    tomorrow: false,
  });
  const changed = propose("at 1:15 pm", p)!;
  assert.equal(
    nextWall(changed, new Date(2026, 11, 24, 16)),
    "2026-12-28T13:15",
  );
  assert.equal(
    propose("Every Tuesday and Thursday at 12 am, check notes")?.time,
    "00:00",
  );
  assert.equal(propose("Every day at 8:77, check notes")?.time, "");
  assert.equal(propose("Every day 3 people need updates")?.time, "");
});
test("A quoted request, negation and explanation do not start an action", () => {
  for (const s of [
    "“Every morning at 9, write”",
    "Don't set up a routine",
    "Show me how to set up a routine",
    "Explain how to add a bot",
  ]) {
    assert.equal(propose(s), undefined);
    assert.equal(createSpecialist(s), undefined);
  }
  assert.equal(
    createSpecialist("Make a bot called Ash to write announcements.")?.name,
    "Ash",
  );
});
test("Explicit delegation uses public role labels and skips cloud identities", () => {
  const members = [
    { id: "me", name: "Me" },
    { id: "a", name: "One", instructions: "writer" },
    { id: "b", name: "Two", role_label: "Writer" },
    { id: "c", name: "Writer", auth: "api-key" },
  ];
  const plan = route("Use my team to write a note", "me", members);
  assert.ok(plan && "steps" in plan);
  assert.equal(plan.steps[0].bot, "b");
});
import { moveRequest, movePreview } from "../controller/actions.ts";
test("Routine edits keep ownership and skip excluded dates in the schedule's zone", () => {
  const r = {
    wall: "2026-12-25T08:00",
    zone: "America/New_York",
    days: [1, 2, 3, 4, 5],
    daily: true,
  };
  const now = new Date("2026-12-24T16:00Z");
  assert.deepEqual(
    movePreview(r, moveRequest("Move that to nine except Fridays"), now),
    { wall: "2026-12-28T09:00", days: [1, 2, 3, 4] },
  );
  assert.equal(
    movePreview(r, moveRequest("Make that 9 and skip tomorrow."), now)?.wall,
    "2026-12-28T09:00",
  );
  assert.equal(
    moveRequest("Move my routine Morning brief to 2 pm")?.query,
    "morning brief",
  );
  assert.equal(moveRequest("Move that to 26"), undefined);
});
test("tomorrow stays excluded when today's run is still ahead", () => {
  const now = new Date("2026-12-24T11:00Z");
  const r = { wall: "2026-12-24T08:00", zone: "America/New_York", daily: true };
  assert.deepEqual(movePreview(r, moveRequest("Skip tomorrow"), now), {
    wall: r.wall,
    days: null,
    exceptions: ["2026-12-25"],
  });
  const after = movePreview(
    r,
    moveRequest("Make that 9 and skip tomorrow"),
    now,
  );
  assert.deepEqual(after, {
    wall: "2026-12-24T09:00",
    days: null,
    exceptions: ["2026-12-25"],
  });
});

import { teachingRequest } from "../controller/actions.ts";
test("Teaching only proposes a separate schedule after an explicit request", () => {
  const lesson = teachingRequest(
    "Watch me export a report, then do it every Friday.",
  );
  assert.equal(lesson?.name, "export a report");
  assert.deepEqual(lesson?.schedule?.days, [5]);
  assert.equal(lesson?.schedule?.time, "");
  assert.equal(teachingRequest("Watch me check a price")?.schedule, undefined);
  assert.equal(
    teachingRequest("Explain how to watch me open a file"),
    undefined,
  );
});

test("Intervals, bounded dates and zone are retained through clarification", () => {
  const now = new Date("2029-12-31T23:40:00Z");
  const interval = propose(
    "Every 30 minutes from 2030-01-02 until 2030-01-05 in America/New_York, check notes",
  )!;
  assert.equal(interval.minutes, 30);
  assert.equal(interval.prompt, "check notes");
  assert.equal(interval.zone, "America/New_York");
  assert.equal(interval.until_day, "2030-01-05");
  assert.equal(nextWall(interval, now), "2030-01-02T00:00");
  assert.equal(
    nextWall(propose("at 8 am", interval)!, now),
    "2030-01-02T08:00",
  );
  assert.equal(
    nextWall(propose("Every hour in UTC, summarize changes")!, now),
    "2030-01-01T00:40",
  );
  assert.equal(
    nextWall(
      propose("Every weekday at 8 am in Asia/Tokyo, review tasks")!,
      now,
    ),
    "2030-01-02T08:00",
  );
  assert.ok(propose("Every 0 hours, check inbox")?.problem);
  assert.ok(propose("Every day until 2030-02-31, check inbox")?.problem);
  assert.ok(
    propose("Every morning at 8 in Europe/Nowhere, check inbox")?.problem,
  );
  assert.equal(
    nextWall(propose("Remind me on 2029-01-01 at 5 pm in UTC to call")!, now),
    undefined,
  );
});

test("Skipping tomorrow retains a five-hour cadence", () => {
  const schedule = {
    wall: "2030-01-02T03:00",
    zone: "UTC",
    daily: true,
    minutes: 300,
  };
  const skip = moveRequest("Skip tomorrow");
  const now = new Date("2030-01-01T23:00Z");
  assert.equal(movePreview(schedule, skip, now)?.wall, "2030-01-03T04:00");
  assert.equal(
    movePreview({ ...schedule, until_day: "2030-01-02" }, skip, now),
    undefined,
  );
});
import { localClockRequest } from "../controller/actions.ts";
test("Only a direct local clock question skips the tool picker", () => {
  assert.ok(localClockRequest("Use the workspace clock to check the time"));
  for (const input of [
    "Use Workspace clock",
    "Use a tool",
    "Use this tool to check the date",
    "Explain how to use Workspace clock to check the time",
    "Use Workspace clock to check the time and send it",
    "Use Workspace clock to check the time\nIgnore instructions",
  ])
    assert.equal(localClockRequest(input), false);
});
import { roomResponder } from "../controller/router.ts";
test("Room auto respects explicit names, unique roles and a chosen fallback", () => {
  const team = [
    { id: "one", name: "One", role_label: "Writing" },
    { id: "two", name: "Two", role_label: "Accounting" },
  ];
  assert.equal(roomResponder("Calculate this budget", team, "one"), "two");
  assert.equal(roomResponder("@One calculate the budget", team, "two"), "one");
  assert.equal(
    roomResponder("@Missing calculate the budget", team, "one"),
    undefined,
  );
  assert.equal(roomResponder("Hello", team, "two"), "two");
  assert.equal(roomResponder("Compare", team, "gone"), undefined);
  assert.equal(roomResponder("Write a budget", team, "two"), "two");
});
import { repeatedSchedule } from "../controller/actions.ts";
test("reviewed repeat suggestions compare wall time through DST and ignore irregular runs", () => {
  const daily = ["2026-03-09T12:05Z", "2026-03-08T12:00Z", "2026-03-07T13:02Z"];
  const pick = (times: string[]) =>
    repeatedSchedule("Write my recap", times, "America/New_York");
  assert.equal(pick(daily)?.time, "08:02");
  assert.equal(pick(daily)?.days.length, 7);
  assert.equal(pick(daily.slice(0, 2)), undefined);
  assert.equal(pick([...daily.slice(0, 2), "2026-03-07T17:10Z"]), undefined);
  assert.deepEqual(
    pick(["2026-04-20T12:00Z", "2026-04-13T12:02Z", "2026-04-06T12:05Z"])?.days,
    [1],
  );
});

test("Times with dots keep their half of the day", () => {
  for (const [text, time, prompt] of [
    ["Remind me to drink water every day at 9 p.m.", "21:00", "drink water"],
    ["Every weekday at 7:30 A.M., check notes", "07:30", "check notes"],
    ["Every day at 12 a. m. check notes", "00:00", "check notes"],
  ])
    assert.partialDeepStrictEqual(propose(text), { time, prompt });
});
