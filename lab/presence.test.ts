import assert from "node:assert/strict";
import test from "node:test";
import { act, expressionAt, settling } from "../ui/motion.ts";
import {
  action,
  describe,
  feeling,
  feelingAfter,
  finished,
  fresh,
  newsOf,
  pauseMotion,
  presence,
  planFor,
  step,
  teamwork,
  type Team,
  type Teamwork,
} from "../ui/presence.ts";
import type { Step } from "../controller/steps.ts";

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

test("An unopened failure waits behind nothing but current work", () => {
  const after = (status: string, more = {}) =>
    presence({ ended: { status }, ...more });
  assert.deepEqual(after("error", { group: true }), {
    signal: "",
    label: "Couldn’t reply",
    stale: false,
    failed: true,
  });
  assert.equal(after("interrupted").label, "Reply interrupted");
  assert.equal(after("expired").label, "Review expired");
  assert.equal(after("expired").signal, "review");
  assert.equal(after("error", { status: "queued" }).signal, "working");
  assert.equal(after("cancelled").label, "Stopped");
});

test("A closed chat says what kind of step it is on", () => {
  const closed = (status: string, doing?: string) =>
    presence({ status, doing });
  assert.deepEqual(closed("running", "Checking Gmail"), {
    signal: "working",
    label: "Checking Gmail",
    stale: false,
  });
  // An older controller doesn't say.
  assert.equal(closed("running").label, "Working");
  // What it did a moment ago says nothing about where it stands now.
  assert.equal(closed("queued", "Checking Gmail").label, "Waiting to start");
  assert.equal(closed("review", "Checking Gmail").label, "Review needed");
  assert.equal(closed("done", "Checking Gmail").label, "");
  assert.equal(
    presence({ status: "running", doing: "Using Gmail", approval: true }).label,
    "Needs your OK",
  );
  assert.equal(feeling(closed("running", "Writing a reply")), "writing");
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
  assert.equal(face({ ended: { status: "error" } }), "stuck");
  assert.equal(face({ status: "review" }), undefined);
  assert.equal(face({ turn: { status: "working", text: "Hi" } }), "writing");
  assert.equal(face({ turn: { status: "working" } }), "pondering");
  for (const [doing, expected] of [
    ["Searching the web", "searching"],
    ["Looking back in this chat", "reading"],
    ["Working with Ada", "coordinating"],
    ["Writing a reply", "writing"],
  ]) {
    assert.equal(face({ status: "running", doing }), expected);
    assert.equal(face({ turn: { status: "tool", detail: doing } }), expected);
  }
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
  // The open chat hears it from the step itself, and is done waiting with it.
  const open = (state: Step["state"]) =>
    presence({
      turn: {
        status: "tool",
        detail: "Using Gmail…",
        steps: [{ n: 1, title: "Send email", service: "Gmail", state }],
      },
    });
  assert.deepEqual(open("asks"), waiting);
  assert.equal(open("going").label, "Using Gmail");
});
const over = (bots: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(bots).map(([bot, status]) => [bot, { status }]),
  );
const told = (tags: string[]) => tags.map(newsOf);
test("background replies and requests are news once, and muted bots stay quiet", () => {
  const first = fresh(undefined, { ended: over({ a: "done" }) }, ["main"], []);
  assert.deepEqual(first.news, []);
  const next = fresh(
    first.now,
    {
      ended: over({ a: "done", b: "done", main: "done", m: "done" }),
      approvals: { c: "Send", m: "Send" },
    },
    ["main"],
    ["m"],
  );
  assert.deepEqual(told(next.news), [
    { bot: "b", event: "done" },
    { bot: "c", event: "approval" },
  ]);
  const again = fresh(
    next.now,
    { ended: over({ b: "done" }), approvals: { c: "Send" } },
    [],
    [],
  );
  assert.deepEqual(again.news, []);
  // Read, then something new arrives.
  const read = fresh(again.now, {}, [], []);
  assert.deepEqual(
    told(fresh(read.now, { ended: over({ b: "done" }) }, [], []).news),
    [{ bot: "b", event: "done" }],
  );
});
test("a closed chat says how its reply ended, and says it once", () => {
  let seen = fresh(undefined, { ended: {} }, [], []).now;
  const look = (status?: string, streamed: string[] = []) => {
    const found = fresh(
      seen,
      { ended: status ? over({ a: status }) : {} },
      streamed,
      [],
    );
    seen = found.now;
    return told(found.news).map((x) => x.event);
  };
  // A finished one replied, a failed one didn't, and a stop was asked for.
  assert.deepEqual(look("done"), ["done"]);
  assert.deepEqual(look(), []);
  assert.deepEqual(look("error"), ["error"]);
  assert.deepEqual(look(), []);
  for (const status of ["cancelled", "denied"])
    assert.deepEqual(look(status), [], status);
  assert.deepEqual(look(), []);
  // A failure is news even when the reply before it is still unread, and so is
  // the reply after that. Looking again repeats nothing.
  assert.deepEqual(look("done"), ["done"]);
  assert.deepEqual(look("interrupted"), ["error"]);
  assert.deepEqual(look("interrupted"), []);
  assert.deepEqual(look("error"), []);
  assert.deepEqual(look("done"), ["done"]);
  // A stop in between doesn't make old news new.
  assert.deepEqual(look("cancelled"), []);
  assert.deepEqual(look("done"), []);
  assert.deepEqual(look(), []);
  // An open chat tells its own news. Closing the chat doesn't tell it again.
  assert.deepEqual(look("done", ["a"]), []);
  assert.deepEqual(look("done"), []);
  assert.deepEqual(look("expired"), ["error"]);
});
test("only a reply that finished is a success", () => {
  for (const status of ["done", "saved", "written"])
    assert.ok(finished(status), status);
  for (const status of [
    "error",
    "interrupted",
    "expired",
    "cancelled",
    "denied",
    "running",
    "something new",
    undefined,
  ])
    assert.ok(!finished(status), String(status));
});
test("a question that closed is taken back once, whatever closed it", () => {
  assert.deepEqual(fresh(undefined, {}, [], []).closed, []);
  const open = fresh(
    undefined,
    { approvals: { a: "Send", b: "Send" } },
    [],
    [],
  );
  assert.deepEqual(open.closed, []);
  const ended = { a: { status: "done" } };
  const next = fresh(open.now, { ended, approvals: { b: "Send" } }, [], []);
  assert.deepEqual(next.closed, ["a"]);
  assert.deepEqual(fresh(next.now, { ended }, [], []).closed, ["b"]);
});
test("a failure between refreshes is news once, including after a later success", () => {
  const look = (seen: Set<string>, failure: number, muted: string[] = []) =>
    fresh(
      seen,
      { ended: { ada: { status: "done", failure, seq: failure + 1 } } },
      [],
      muted,
    );
  const first = look(new Set(), 41);
  assert.deepEqual(told(first.news), [{ bot: "ada", event: "error" }]);
  assert.deepEqual(look(first.now, 41).news, []);
  assert.deepEqual(told(look(first.now, 43).news), [
    { bot: "ada", event: "error" },
  ]);
  assert.deepEqual(look(first.now, 43, ["ada"]).news, []);
  assert.deepEqual(
    fresh(
      new Set(),
      { ended: { ada: { status: "done", silent: true } } },
      [],
      [],
    ).news,
    [],
  );
  assert.deepEqual(presence({ ended: { status: "done", failure: 41 } }), {
    signal: "",
    label: "Earlier reply failed",
    failed: true,
    stale: false,
  });
});
test("only current work animates the roster", () => {
  for (const status of ["running", "coordinating", "writing"])
    assert.equal(pauseMotion(presence({ status })), false);
  for (const state of [
    presence({ status: "queued" }),
    presence({ status: "running", approval: true }),
    presence({ status: "running", online: false }),
    { ...presence({ status: "running" }), stopping: true as const },
  ])
    assert.equal(pauseMotion(state), true);
});
test("working movements stay in bounds and meet at their loop seams", () => {
  for (const [mood, length] of [
    ["focused", 8.6],
    ["searching", 4.4],
    ["pondering", 4.8],
    ["reading", 6.4],
    ["coordinating", 4],
    ["writing", 2.6],
  ] as const) {
    const pose = (t: number) => act(mood, 0, t, t);
    assert.deepEqual(pose(0), pose(length), mood);
    const yaw = [];
    for (let t = 0; t < length; t += 1 / 30) {
      const p = pose(t);
      assert.ok(
        Math.abs(p.yaw) <= 26 &&
          Math.abs(p.pitch) <= 24 &&
          Math.abs(p.tilt) <= 13,
        mood,
      );
      yaw.push(p.yaw);
    }
    assert.ok(Math.max(...yaw) - Math.min(...yaw) > 25, mood);
  }
});
test("the inline glance starts at rest, holds, and returns without a jump", () => {
  const pose = (t: number) => act("focused", 7, 100, t);
  assert.deepEqual(pose(0), pose(2.6));
  assert.deepEqual(pose(1.42), pose(1.87));
  assert.ok(pose(0.38).yaw < 0 && pose(1.42).yaw > 0);
});

test("the two faces take turns, while a roll crosses both rims", () => {
  const mini = (t: number) => expressionAt(t, true);
  const row = (t: number) => expressionAt(t, false);
  assert.deepEqual(mini(1.32), mini(0));
  assert.deepEqual(mini(2.6), mini(0));
  assert.ok(row(1.32).height < 0.55 && row(0.32).height > 1.1);
  assert.ok(row(3.09).lift < -0.9 && row(3.11).lift > 0.9);
  assert.equal(mini(3.09).lift, 0);
  assert.ok(row(5).tilt * row(16).tilt < 0);
  for (const mood of ["writing", "reading", "coordinating"] as const) {
    assert.notDeepEqual(act(mood, 25, 1, 1), act(mood, 25, 1, 1, true));
  }
  for (const inline of [true, false]) {
    for (let i = 0; i < 30 * 60; i++) {
      const { width, height, tilt, lift } = expressionAt(i / 30, inline, 7);
      assert.ok(width > 0 && width < 1.2 && height >= 0.5 && height < 1.3);
      assert.ok(Math.abs(tilt) <= 13 && Math.abs(lift) <= 1);
    }
  }
});

test("a failure, an interruption and a stop look and read differently", () => {
  const after = (status: string) =>
    presence({ ended: { status } as Parameters<typeof presence>[0]["ended"] });
  const error = after("error"),
    cut = after("interrupted"),
    stop = after("cancelled");
  assert.equal(feeling(error), "stuck");
  assert.equal(feeling(cut), "interrupted");
  assert.equal(feeling(stop), undefined);
  assert.equal(new Set([error, cut, stop].map((x) => x.label)).size, 3);
  // The open chat agrees with the list.
  for (const status of ["error", "interrupted", "cancelled", "done", ""])
    assert.equal(
      feelingAfter(status),
      status ? feeling(after(status)) : undefined,
      status,
    );
});
test("a face that stopped comes to rest, so it can stop drawing", () => {
  for (const mood of ["stuck", "interrupted"] as const) {
    const end = settling[mood]! / 1000;
    const pose = act(mood, 7, end, end);
    for (const later of [0.1, 5, 600]) {
      const next = act(mood, 7, end + later, end + later);
      for (const key of ["yaw", "pitch", "tilt"] as const)
        assert.ok(
          Math.abs(next[key] - pose[key]) < 0.5,
          `${mood} ${key} still moves`,
        );
    }
  }
});
