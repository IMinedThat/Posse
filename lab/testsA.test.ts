import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error The stand-in is also used directly from plain Node.
import { appsBehind } from "./app-world.mjs";

test("nested calendar entries never reopen occupied time", () => {
  const { world, run } = appsBehind();
  world.events = [
    { start: "09:00", end: "12:00" },
    { start: "10:00", end: "11:00" },
    { start: "11:30", end: "12:30" },
  ];
  const slots = run("GOOGLECALENDAR_FIND_FREE_SLOTS", {
    items: ["primary"],
    time_min: "08:00",
    time_max: "13:00",
  });
  assert.deepEqual(slots.calendars.primary.free, [
    { start: "08:00", end: "09:00" },
    { start: "12:30", end: "13:00" },
  ]);
});

for (const [slug, args, field] of [
  ["GMAIL_FETCH_EMAILS", { max_results: 1.5 }, "max_results"],
  ["GOOGLESHEETS_SEARCH_SPREADSHEETS", { search_type: "all" }, "search_type"],
  ["ASANA_CREATE_A_TASK", { data: null }, "data"],
] as const)
  test(`rejects invalid ${slug}.${field} before dispatch`, () => {
    assert.throws(() => appsBehind().run(slug, args), {
      name: "AssertionError",
      message: new RegExp(slug + "\\." + field),
    });
  });
