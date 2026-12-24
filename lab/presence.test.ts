import assert from "node:assert/strict";
import test from "node:test";
import {
  action,
  describe,
  feeling,
  fresh,
  presence,
  planFor,
  step,
  teamwork,
  type Team,
  type Teamwork,
} from "../ui/presence.ts";

test("One presentation per state, with a decision ahead of ordinary work", () => {
  const states: [Parameters<typeof presence>[0], string, string][] = [
    [{ status: "review", group: true }, "review", "Review needed"],
    [{ turn: { status: "review" }, group: true }, "review", "Review needed"],
    [{ status: "queued" }, "working", "Waiting to start"],
    [{ status: "running" }, "working", "Working"],
    [{ status: "writing" }, "working", "Saving a file"],
    [{ status: "coordinating" }, "working", "Working with others"],
    [
      {
        turn: { status: "delegating", detail: "Working with Quill and Patch…" },
      },
      "working",
      "Working with Quill and Patch",
    ],
    [{ turn: { status: "working", text: "" } }, "working", "Thinking"],
    [{ turn: { status: "reviewing" } }, "working", "Reviewing the call"],
    [{ turn: { status: "working", text: "Hi" } }, "working", "Writing a reply"],
    [{ group: true }, "working", "Working in a group"],
    [{}, "", ""],
  ];
  for (const [input, signal, label] of states)
    assert.deepEqual(presence(input), { signal, label, stale: false });
  for (const status of [
    "done",
    "error",
    "interrupted",
    "expired",
    "denied",
    "cancelled",
    "saved",
    "written",
  ])
    assert.equal(presence({ turn: { status } }).signal, "", status);
});

test("An unopened failure waits for attention behind nothing but current work", () => {
  assert.deepEqual(presence({ failed: "error", group: true }), {
    signal: "review",
    label: "Couldn’t reply",
    stale: false,
  });
  assert.equal(presence({ failed: "interrupted" }).label, "Reply interrupted");
  assert.equal(presence({ failed: "expired" }).label, "Review expired");
  assert.equal(
    presence({ failed: "error", status: "queued" }).signal,
    "working",
  );
  assert.equal(presence({ failed: "cancelled" }).label, "");
});

test("Only a confirmed computer step signals the computer", () => {
  const detail = "Opening example.com…";
  assert.equal(
    presence({ turn: { status: "tool", detail } }).signal,
    "working",
  );
  assert.equal(
    presence({ turn: { status: "tool", detail, computer: "private" } }).signal,
    "computer",
  );
  // The reply that follows no longer uses the display.
  assert.equal(
    presence({ turn: { status: "working", text: "Done", computer: "private" } })
      .signal,
    "working",
  );
});

test("Computer progress never repeats a title, label or typed value", () => {
  for (const [detail, expected] of [
    ["Filling Password for alex@example.com…", "Filling in a field"],
    ["Checking controls on Payroll · Q4 salaries…", "Checking the page"],
    ["Opening Approve transfer to Alex…", "Opening a page"],
    ["Opening docs.example.com…", "Opening docs.example.com"],
    ["Opening the browser…", "Opening the browser"],
    ["Step 2 of 3", "Step 2 of 3"],
    ["Token abc123", "Using the computer"],
  ])
    assert.equal(action(detail, true), expected);
  assert.equal(action("Reading search_docs…"), "Reading search docs");
  assert.equal(action("Writing an answer…"), "Writing an answer");
  assert.equal(action("x".repeat(90)), "Working");
});

test("A lost connection marks the last state as stale without ending it", () => {
  const state = presence({ status: "running", online: false });
  assert.deepEqual(state, { signal: "working", label: "Working", stale: true });
  assert.equal(describe(state), "Reconnecting · last seen working");
  assert.equal(describe(presence({ online: false })), "");
});

test("A plan names who helped, who stopped and what waits", () => {
  const name = (id: string) => ({ q: "Quill", p: "Patch", main: "Chief" })[id]!;
  const plan = (state: string, ...statuses: string[]): Team => ({
    id: "plan",
    goal: "Write and check",
    state,
    steps: [
      { bot: "q", text: "Write", after: [], status: statuses[0], run: "a" },
      { bot: "p", text: "Check", after: [0], status: statuses[1], run: "b" },
      { bot: "main", text: "", after: [0, 1], status: statuses[2] },
    ],
  });
  const read = (...args: Parameters<typeof plan>) => {
    const { state, label, count } = teamwork(plan(...args), name);
    return [state, label, count].join(" · ");
  };
  assert.equal(
    read("active", "done", "running", "waiting"),
    "active · Working with Quill and Patch · 1 of 2 done",
  );
  assert.equal(
    read("active", "done", "error", "waiting"),
    "attention · Patch couldn’t finish · 1 of 2 done",
  );
  assert.equal(
    read("paused", "interrupted", "cancelled", "waiting"),
    "attention · 2 parts didn’t finish · 0 of 2 done",
  );
  assert.equal(
    read("paused", "done", "waiting", "waiting"),
    "paused · Team paused · 1 of 2 done",
  );
  assert.equal(
    read("stopped", "done", "cancelled", "skipped"),
    "stopped · Team stopped · 1 of 2 done",
  );
  // The final reply can land before the plan is marked done, and not otherwise.
  assert.equal(
    read("active", "done", "done", "done"),
    "done · Worked with Quill and Patch · 2 of 2 done",
  );
  assert.equal(read("active", "done", "done", "running").slice(0, 6), "active");
  assert.deepEqual(
    [0, 1, 2].map((n) =>
      step(plan("active", "running", "waiting", "waiting"), n, name),
    ),
    ["Working", "After Quill", "After the others"],
  );
  assert.equal(
    step(plan("active", "error", "waiting", "waiting"), 1, name),
    "On hold",
  );
  assert.equal(
    planFor([plan("done", "done", "done", "done")], "other"),
    undefined,
  );
});

test("A stalled plan outranks the turn that is still coordinating", () => {
  const turn = { status: "delegating", detail: "Working with Quill and Patch" };
  assert.equal(presence({ turn }).signal, "working");
  const team = {
    state: "attention",
    label: "Patch couldn’t finish",
    count: "",
  };
  assert.deepEqual(presence({ turn, team: team as Teamwork }), {
    signal: "review",
    label: "Patch couldn’t finish",
    stale: false,
  });
});

test("a face shows only what its label says", () => {
  const face = (input: Parameters<typeof presence>[0]) =>
    feeling(presence(input));
  assert.equal(face({ failed: "error" }), "stuck");
  assert.equal(face({ status: "review" }), undefined);
  assert.equal(face({ turn: { status: "working", text: "Hi" } }), "writing");
  assert.equal(face({ turn: { status: "working" } }), undefined);
  assert.equal(face({}), undefined);
  const plan = (state: Teamwork["state"], label: string) =>
    face({
      turn: { status: "coordinating" },
      team: { state, label, count: "" },
    });
  assert.equal(plan("paused", "Team paused"), "asleep");
  assert.equal(plan("attention", "Quill couldn’t finish"), "stuck");
});

test("a bot waiting for an OK says so before anything else", () => {
  const waiting = presence({ status: "running", approval: true });
  assert.equal(waiting.signal, "review");
  assert.equal(waiting.label, "Needs your OK");
  assert.equal(feeling(waiting), undefined);
});
test("background replies and requests are news once, and muted bots stay quiet", () => {
  const first = fresh(undefined, { updated: ["a"] }, ["main"], []);
  assert.deepEqual(first.news, []);
  const next = fresh(
    first.now,
    { updated: ["a", "b", "main", "m"], approvals: { c: "Send", m: "Send" } },
    ["main"],
    ["m"],
  );
  assert.deepEqual(next.news, ["b", "ok-c"]);
  const again = fresh(
    next.now,
    { updated: ["b"], approvals: { c: "Send" } },
    [],
    [],
  );
  assert.deepEqual(again.news, []);
  // Read, then something new arrives.
  const read = fresh(again.now, {}, [], []);
  assert.deepEqual(fresh(read.now, { updated: ["b"] }, [], []).news, ["b"]);
});
