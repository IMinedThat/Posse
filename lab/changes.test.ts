import assert from "node:assert/strict";
import test from "node:test";
import { apps } from "../controller/app-catalog.ts";
import { named } from "../controller/app-actions.ts";
import type { Step } from "../controller/steps.ts";
import {
  closing,
  gist,
  isMail,
  laidOut,
  line,
  outcome,
  parts,
  place,
  said,
  unmade,
} from "../ui/changes.ts";

// One step, unless told otherwise a mail that went out.
const step = (more: Partial<Step> = {}): Step => ({
  n: 1,
  title: "Send email",
  service: "Gmail",
  asked: [
    ["To", "ana@example.test"],
    ["Subject", "Tuesday"],
    ["Message", "See you at ten."],
  ],
  write: true,
  state: "done",
  ...more,
});
const task = { title: "Add task", service: "Todoist" };
const changes = apps.flatMap((app) => app.actions.filter((a) => a.write));

test("every change in every app can be said in plain words", () => {
  assert.ok(changes.length > 50);
  for (const { title } of changes) {
    const at = (state: Step["state"]) =>
      outcome([step({ title, state })], true);
    // Only something nobody thought of is just a “change”.
    assert.match(
      at("done"),
      /^(?!Change )[A-Z][a-z-]+(?: [a-z-]+){1,5}$/,
      title,
    );
    const word = at("done").split(" ").at(-1)!;
    const end = new RegExp(word + "$");
    assert.equal(
      at("unsure"),
      at("done").replace(end, "may have been " + word),
    );
    assert.equal(at("over"), at("done").replace(end, "not " + word));
  }
  const words = (title: string, n = 1) =>
    outcome(Array(n).fill(step({ title })), true);
  assert.equal(words("Send reply with quoted thread"), "Reply sent");
  assert.equal(words("Add expense, split equally"), "Expense added");
  assert.equal(words("Move event without telling guests"), "Event moved");
  assert.equal(words("Comment on issue or pull request"), "Comment posted");
  assert.equal(words("Post in channel"), "Message posted");
  assert.equal(words("Overwrite cells"), "Cells overwritten");
  assert.equal(words("constructor"), "Change made");
  // Several of them.
  assert.equal(words("Send email", 2), "2 emails sent");
  assert.equal(words("Send reply", 3), "3 replies sent");
  assert.equal(words("Add person", 2), "2 people added");
  assert.equal(words("Overwrite cells", 2), "Cells overwritten");
  assert.equal(
    outcome([step({ state: "unsure" }), step({ state: "unsure" })], true),
    "2 emails may have been sent",
  );
});

test("an email is called the same with every mailbox, and before there is one", () => {
  const read = (more: Partial<Step>, n = 1) => {
    const { name, became } = line(Array(n).fill(step(more)), true);
    return [name, became];
  };
  for (const service of ["Email", "Gmail", "Gmail · Work", "Outlook"]) {
    assert.ok(isMail(step({ service })));
    assert.deepEqual(read({ service }), ["Email", "Sent"]);
  }
  assert.deepEqual(read({ title: "Send reply with quoted thread" }), [
    "Reply",
    "Sent",
  ]);
  assert.deepEqual(read({ state: "declined" }), ["Email", "Discarded"]);
  assert.deepEqual(read({ state: "over" }), ["Email", "Not sent"]);
  assert.deepEqual(read({ state: "replaced" }), ["Email", "Older version"]);
  assert.deepEqual(read({}, 2), ["2 emails", "Sent"]);
  assert.deepEqual(read({ state: "unsure" }, 3), [
    "3 emails",
    "May have been sent",
  ]);
  assert.equal(place(step()), "Gmail");
  assert.equal(place(step({ service: "Email" })), "");
  // Anything else goes by the name of its app, also in the same app.
  for (const [more, ...expected] of [
    [task, "Todoist", "Task added"],
    [{ title: "Save draft" }, "Gmail", "Draft saved"],
    [{ title: "Send message", service: "Slack" }, "Slack", "Message sent"],
    [{ service: "Intercom" }, "Intercom", "Email sent"],
  ] as const) {
    assert.ok(!isMail(step(more)));
    assert.deepEqual(read(more), expected);
  }
});

test("the details say how each step ended, and why nothing came of one", () => {
  const line = (more: Partial<Step>, over = true) => {
    const one = step(more);
    return [said(one, over), unmade(one, over)].filter(Boolean).join(", ");
  };
  for (const state of ["going", "asks", "sent"] as const)
    assert.equal(line({ state }, false), "Send email");
  assert.equal(line({}), "Email sent");
  assert.equal(line({ state: "sent" }), "Email may have been sent");
  assert.equal(line({ state: "unsure" }), "Email may have been sent");
  assert.equal(line({ state: "declined" }), "Email not sent, You discarded it");
  assert.equal(
    line({ state: "late" }),
    "Email not sent, Nobody answered in time",
  );
  assert.equal(line({ state: "failed" }), "Email not sent, Didn’t work");
  assert.equal(
    line({ state: "replaced" }),
    "Older version, A newer version took its place",
  );
  // One that waits isn't over because the reply is.
  for (const over of [true, false])
    for (const state of ["draft", "sending"] as const)
      assert.equal(line({ state }, over), "Send email");
  for (const state of ["going", "asks", "over"] as const)
    assert.equal(line({ state }), "Email not sent, The reply ended first");
  // What it looked at reads the same way, and a name stays a name.
  const look = (title: string, state: Step["state"] = "done") =>
    line({ title, write: false, state });
  assert.equal(look("Search the web"), "Searched the web");
  assert.equal(look("Find free time"), "Looked for free time");
  assert.equal(look("Current time"), "Current time");
  assert.equal(
    look("Search the web", "going"),
    "Search the web, The reply ended first",
  );
});

test("a card shows a change like the app does, and leaves nothing out", () => {
  assert.deepEqual(laidOut(step()), {
    head: "Tuesday",
    rows: [{ name: "To", value: "ana@example.test" }],
    text: ["See you at ten."],
    codes: [],
  });
  // Which account it is only comes up when there are several.
  assert.deepEqual(laidOut(step({ service: "Gmail · Work" })).rows[0], {
    name: "From",
    value: "Work",
  });
  // Which thread an answer belongs to is a code, and whom it goes to says more.
  const answer = laidOut(
    step({
      title: "Send reply",
      asked: [
        ["Thread ID", "18c2f"],
        ["To", "ana@example.test"],
        ["Reply", "Ten works."],
      ],
    }),
  );
  assert.deepEqual(
    [answer.rows[0].value, answer.text, answer.codes],
    ["ana@example.test", ["Ten works."], []],
  );
  // Without that, the code is all there is.
  const blind = [["Email ID", "m1"]] as [string, string][];
  assert.equal(
    laidOut(step({ title: "Send reply", service: "Outlook", asked: blind }))
      .codes[0].value,
    "m1",
  );
  // An email says so itself, with the address.
  const from = ["From", "sam@example.test"] as [string, string];
  const { asked } = step();
  assert.deepEqual(
    laidOut(step({ service: "Gmail · Work", asked: [from, ...asked!] })).rows,
    [
      { name: "From", value: "sam@example.test" },
      { name: "To", value: "ana@example.test" },
    ],
  );
  assert.deepEqual(
    laidOut(step({ ...task, service: "Todoist · Home", asked: [] })),
    {
      head: undefined,
      rows: [{ name: "Account", value: "Home" }],
      text: [],
      codes: [],
    },
  );
  // A time is said the way people say it, but never inside someone's words.
  const at = "2026-12-29T18:00:00+01:00";
  const event = laidOut(
    step({
      asked: [
        ["Event title", at],
        ["Start with UTC offset", at],
        ["Due", "tomorrow at 3pm"],
        ["Agenda", at],
      ],
    }),
  );
  assert.deepEqual([event.head, event.text], [at, [at]]);
  assert.deepEqual(event.rows, [
    {
      name: "Start",
      value: new Date(at).toLocaleString(undefined, {
        dateStyle: "full",
        timeStyle: "short",
      }),
    },
    { name: "Due", value: "tomorrow at 3pm" },
  ]);

  const seen = new Map<string, Set<string>>();
  for (const action of changes) {
    const keys = Object.keys(action.fields);
    const card = laidOut(
      step({
        service: "App",
        asked: keys.map((k) => [named(action, k), "value of " + k]),
      }),
    );
    const { head, rows, text, codes } = card;
    assert.deepEqual(
      [head, ...rows.map((r) => r.value), ...text, ...codes.map((c) => c.value)]
        .filter(Boolean)
        .sort(),
      keys.map((k) => "value of " + k).sort(),
      action.slug,
    );
    // Its words have no name on the card, so there can only be one of them.
    assert.ok(text.length < 2, action.slug);
    for (const { name } of rows) assert.doesNotMatch(name, /\bIDs?\b/, name);
    for (const { name } of rows)
      seen.set(name, (seen.get(name) ?? new Set()).add(action.slug));
  }
  // A person's own words that nobody thought of would end up in a small row.
  assert.deepEqual(
    [...seen.keys()].filter((name) =>
      /\b(?:text|message|comment|note|description|body|content)\b/i.test(name),
    ),
    [],
  );
});

test("the line a change leaves behind says which one it was", () => {
  assert.equal(gist(step()), "ana@example.test · Tuesday");
  // Discarded before anybody said where it goes.
  const [, ...words] = step().asked!;
  assert.equal(gist(step({ asked: [["To", ""], ...words] })), "Tuesday");
  // More people are counted. Whoever gets a hidden copy is only named inside.
  const many: [string, string][] = [
    ["To", "ana@example.test, leo@example.test"],
    ["Cc", "mia@example.test"],
    ["Bcc", "zoe@example.test, kim@example.test"],
    ...words,
  ];
  assert.equal(
    gist(step({ asked: many })),
    "ana@example.test +2, 2 Bcc · Tuesday",
  );
  // Several emails on one line only have room for whom they go to.
  assert.equal(gist(step(), true), "ana@example.test");
  assert.equal(gist(step({ asked: [["Task", "Buy tea"]] })), "Buy tea");
  assert.equal(
    gist(
      step({
        title: "Create contact",
        asked: [
          ["First name", "Ana"],
          ["Email", "ana@example.test"],
        ],
      }),
    ),
    "ana@example.test",
  );
  assert.equal(
    gist(
      step({
        asked: [
          ["Channel or conversation ID", "C1"],
          ["Message", "Hi all"],
        ],
      }),
    ),
    "Hi all",
  );
  // The words of an email, without the signs for its formatting.
  assert.equal(
    gist(step({ title: "Send reply", asked: [["Reply", "**Yes**, gladly"]] })),
    "Yes, gladly",
  );
  assert.equal(gist(step({ asked: [["Task ID", "81"]] })), "");
  assert.equal(gist(step({ asked: undefined })), "");
});

test("a card stands where the change came up, between whole paragraphs", () => {
  // What is said, with a card as the name of its steps and how they stand.
  const read = (text: string, steps: Step[], over = true) =>
    parts({ text, steps }, over).map((p) =>
      "text" in p ? p.text : p.steps.map((s) => s.n),
    );
  assert.deepEqual(read("Done.", []), ["Done."]);
  assert.deepEqual(read("", []), []);
  assert.deepEqual(read("Done.", [step({ at: 0 })]), [[1], "Done."]);
  const talk = "I’ll write it.\n\nIt’s sent.\n\nAnything else?";
  assert.deepEqual(read(talk, [step({ at: 14 })]), [
    "I’ll write it.",
    [1],
    "It’s sent.\n\nAnything else?",
  ]);
  // Some of the words before it can arrive after it.
  assert.deepEqual(read(talk, [step({ at: 6 })])[0], "I’ll write it.");
  assert.deepEqual(read("I’ll wri", [step({ at: 6 })]), ["I’ll wri", [1]]);
  // Words that ended with a new line need no other one.
  assert.deepEqual(read("Here:\nSent.", [step({ at: 6 })]), [
    "Here:",
    [1],
    "Sent.",
  ]);
  // The first line keeps its place, because it can be part of a table or code.
  assert.deepEqual(read("\n    code\n", []), ["    code"]);

  // Two in one place, and one later.
  const twice = [
    step({ at: 14 }),
    step({ n: 2, at: 14, ...task }),
    step({ n: 3, at: 26 }),
  ];
  assert.deepEqual(read(talk, twice), [
    "I’ll write it.",
    [1],
    [2],
    "It’s sent.",
    [3],
    "Anything else?",
  ]);
  // Several of a kind are one card, unless they ended differently or words come
  // between them.
  const same = (...more: Partial<Step>[]) =>
    read(
      "",
      more.map((m, i) => step({ ...m, n: i + 1 })),
    );
  assert.deepEqual(same({}, {}, {}), [[1, 2, 3]]);
  assert.deepEqual(same({}, { state: "unsure" }, {}), [[1], [2], [3]]);
  assert.deepEqual(same({}, { service: "Outlook" }), [[1], [2]]);
  assert.deepEqual(same({}, task, task), [[1], [2, 3]]);
  // An older version isn't one that was discarded.
  const older = { state: "replaced" } as const;
  assert.deepEqual(same(older, older, { state: "declined" }), [[1, 2], [3]]);
  assert.equal(outcome([step(older), step(older)], true), "2 older versions");
  // Each email that waits has a card of its own.
  const waits = { state: "draft", ask: "q" } as const;
  assert.deepEqual(same(waits, waits), [[1], [2]]);
  // One that waits for an answer is never among those that are settled.
  assert.deepEqual(
    read("", [step(), step({ n: 2, ask: "q", state: "asks" })], false),
    [[1], [2]],
  );
});

test("the chat shows what is asked and what was changed, not what was tried", () => {
  const shown = (more: Partial<Step>, over = false) =>
    parts({ text: "", steps: [step(more)] }, over).length > 0;
  // From the question to the answer it stays on screen.
  for (const state of ["asks", "going", "sent"] as const)
    assert.ok(shown({ state, ask: "q" }), state);
  // A bot that needn't ask says what it's doing in its own line until then.
  for (const state of ["going", "sent", "failed"] as const)
    assert.ok(!shown({ state }), state);
  for (const state of ["done", "unsure", "declined", "late", "over"] as const)
    assert.ok(shown({ state }), state);
  // It was told to go ahead, so it says that nothing came of it.
  assert.ok(shown({ state: "failed", ask: "q" }));
  // A reply that ended halfway through one.
  for (const state of ["going", "sent", "asks"] as const)
    assert.ok(shown({ state }, true), state);
  assert.ok(!shown({ write: false }));
  // An email stays on screen until the person decided, and says what became of it.
  for (const over of [true, false])
    for (const state of ["draft", "sending", "replaced"] as const)
      assert.ok(shown({ state, ask: "q" }, over), state);
  // The chat has a line of its own for these.
  assert.ok(!shown({ title: "Remember a fact", service: "" }));
});

test("the line below a reply says why it ended and what to check", () => {
  const why = "ChatGPT isn’t answering right now. Try again in a moment.";
  const failed = (...steps: Step[]) => closing(steps, "error", why);
  assert.deepEqual(failed(), { text: why, again: true });
  assert.equal(failed(step({ write: false })).text, why);
  assert.deepEqual(closing(undefined, "cancelled", "Cancelled"), {
    text: "Cancelled",
    again: true,
  });
  // It was made, so nobody is asked to do it again.
  assert.deepEqual(failed(step()), {
    text: "ChatGPT isn’t answering right now.",
    again: false,
  });
  // Its email waits on the card, and another try would only write it again.
  for (const state of ["draft", "sending"] as const)
    assert.deepEqual(failed(step({ state })), {
      text: "ChatGPT isn’t answering right now.",
      again: false,
    });
  // It may have been. That matters more than why.
  for (const state of ["sent", "unsure"] as const)
    assert.deepEqual(failed(step({ state })), {
      text: "Check Gmail before you try again.",
      again: true,
    });
  // It was still open, or it was never made.
  for (const state of [
    "going",
    "asks",
    "over",
    "declined",
    "late",
    "failed",
  ] as const)
    assert.deepEqual(failed(step({ state })), { text: why, again: true });
  // One of two is still to be done.
  assert.deepEqual(failed(step(), step({ state: "over" })), {
    text: why,
    again: true,
  });
  assert.equal(
    failed(
      step({ service: "Gmail · Work", state: "sent" }),
      step({ service: "Gmail · Home", state: "sent" }),
      step({ ...task, state: "sent" }),
    ).text,
    "Check Gmail and Todoist before you try again.",
  );
  assert.equal(failed(step({ service: "", state: "sent" })).text, why);

  // A stop comes first, because the person asked for it.
  const stopped = (...steps: Step[]) =>
    closing(steps, "cancelled", "Cancelled").text;
  assert.equal(stopped(step()), "Cancelled");
  assert.equal(
    stopped(step({ state: "sent" })),
    "Cancelled. Check Gmail before you try again.",
  );
  // A team has its own word for it.
  assert.equal(closing([step()], "cancelled", "").text, "");

  // A finished reply speaks for itself, except for what nobody can vouch for.
  assert.equal(closing([step()], "done", "completed").text, "");
  assert.equal(
    closing([step(), step({ state: "unsure" })], "done", "completed").text,
    "Check Gmail before you try again.",
  );
});
