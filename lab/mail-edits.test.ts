import assert from "node:assert/strict";
import test from "node:test";
import {
  addressProblem,
  isAddress,
  onlyAddress,
} from "../controller/app-actions.ts";
import { apps } from "../controller/app-catalog.ts";
import { inputs } from "../controller/composio-api.ts";
import {
  boxes,
  edited,
  email,
  final,
  fitted,
  keeping,
  lacks,
  merged,
  older,
  told,
  type Draft,
} from "../controller/drafts.ts";
import { html, parse } from "../controller/mail-format.ts";
import { problemsWith } from "../controller/mail-rules.ts";
import { linkTo } from "../ui/mail-link.ts";
import { History } from "../ui/mail-place.ts";
import { Pen } from "../ui/pen.ts";

const mailboxes = apps.filter((app) => app.owner);
const act = (slug: string) =>
  mailboxes.flatMap((a) => a.actions).find((a) => a.slug === slug)!;
const body = "Hi Ana,\n\nSee you Friday at ten.\n\nBest,\nSam";
const draft = (more: Partial<Draft> = {}): Draft => ({
  id: "a1b2c3d4-0000-4000-8000-000000000000",
  run: "first",
  step: 1,
  account: "work",
  action: email.slug,
  args: { to: "ana@example.test", subject: "Friday", body },
  state: "open",
  changed: new Date(2026, 11, 25),
  ...more,
});

test("Gmail and Outlook get exactly what the card shows", () => {
  const texts = [
    body,
    "See you **Friday**.\n\n- tea\n- _milk_\n\n[Map](https://example.test/m)\n\n-- \nSam",
    "1. One\n2. Two\n\nhttps://example.test/a_b",
    "At ~~ten~~ **~~nine~~ eight**, see [the ~~old~~ map](https://example.test/m)",
  ];
  for (const text of texts) {
    const card = html(parse(text));
    const rich = /<(?:b|i|s|ul|ol)\b|>Map</.test(card);
    const wrote = [];
    for (const app of mailboxes)
      for (const action of app.actions.filter((a) => a.draft || a.folder)) {
        const names = Object.keys(action.fields);
        const args =
          action.draft === email.draft
            ? fitted(action, { ...draft().args, body: text })
            : Object.fromEntries(
                names
                  .filter((k) => !/^b?cc/.test(k))
                  .map((k) => [
                    k,
                    k === names.at(-1)
                      ? text
                      : k === "subject"
                        ? "Friday"
                        : "ana@example.test",
                  ]),
              );
        const sent = inputs(action, args);
        // Every text of an email goes this way, so none can be left out.
        assert.equal(sent.is_html, rich, action.slug);
        const content = sent[names.at(-1)!];
        assert.equal(
          content,
          rich ? `<div dir="auto">${card}</div>` : text,
          action.slug,
        );
        wrote.push(content);
      }
    assert.equal(wrote.length, 6);
    assert.equal(new Set(wrote).size, 1, "a mailbox got something else");
  }
});

test("each address has to be a whole one, and what is wrong is said", () => {
  for (const to of [
    "ana@example.test",
    "ana.ruiz+x@mail.example.co.uk",
    "o'neil@example.test",
    "ana@bücher.example",
  ]) {
    assert.ok(isAddress(to), to);
    assert.equal(addressProblem(` ${to} `), "");
  }
  for (const [to, says] of [
    ["", /^Enter the address/],
    ["leo", /needs an @/],
    ["leo@", /^Check this address/],
    ["leo@example", /^Check/],
    ["leo@example..test", /^Check/],
    [".leo@example.test", /^Check/],
    ["leo@-example.test", /^Check/],
    ["leo @example.test", /^Check/],
    ["Leo <leo@example.test>", /^Check/],
    ["a@b.test, c@d.test", /^Check/],
    ["a@b.test; c@d.test", /^Check/],
    ["a@b@c.test", /^Check/],
    ["leo@example.test\u202e", /invisible/],
    ["l\u200beo@example.test", /invisible/],
    ["leo\u00ad@example.test", /invisible/],
    ["leo@example.test\nana@example.test", /invisible/],
    ["leo@example.test ana@example.test", /^Check/],
    ["leo@example.test,", /^Check/],
    ["mailto:leo@example.test", /^Check/],
    ["mailto:leo@example.test?cc=ana@example.test", /^Check/],
    ["leo@192.168.0.1", /^Check/],
    ["leo@example.t", /^Check/],
    ["leo@localhost", /^Check/],
    ["l".repeat(65) + "@example.test", /^Check/],
    ["leo@" + "a.".repeat(130) + "test", /too long/],
    ["leo@" + "a".repeat(64) + ".test", /^Check/],
    ["“leo”@example.test", /^Check/],
    ["leo＠example.test", /needs an @/],
  ] as const) {
    assert.ok(!isAddress(to), to);
    assert.match(addressProblem(to), says, to);
  }
});

test("the card and Posse find the same things wrong, in the same words", () => {
  const long = "x".repeat(16001);
  for (const to of [
    "",
    " ",
    "me",
    "leo",
    "leo@",
    "a@b.test, c@d.test",
    "a@b.test",
  ])
    for (const subject of ["", " ", "Hi", "x".repeat(1001)])
      for (const text of ["", "\n", "Hello", long]) {
        const args = { to, cc: "", bcc: "", subject, body: text };
        const card = problemsWith(args, true);
        assert.equal(
          lacks({ args: final({ args }, email) }, email),
          card[0]?.text ?? "",
          JSON.stringify([to, subject.length, text.length]),
        );
      }
  // Only a new email can go to the person themselves.
  assert.equal(problemsWith({ to: "me", body: "x" }, false)[0].box, "to");
  assert.deepEqual(problemsWith({ body: "x" }, false), []);
});

test("an address from another program is taken over, and nobody is left out", () => {
  for (const text of [
    "ana@example.test",
    " ana@example.test\n",
    "Ana Ruiz <ana@example.test>",
    '"Ruiz, Ana" <ana@example.test>',
    "“ana@example.test” <ana@example.test>",
    "mailto:ana@example.test",
    "\u200bana@example.test\ufeff",
  ])
    assert.equal(onlyAddress(text), "ana@example.test", text);
  for (const text of [
    "",
    "Ana",
    "ana@example.test, leo@example.test",
    "Ana <ana@example.test>, Leo <leo@example.test>",
    "ana@example.test <leo@example.test>",
    "ana\nleo@example.test",
    "mailto:ana@example.test?bcc=leo@example.test",
  ])
    assert.equal(onlyAddress(text), undefined, text);
});

test("nothing that was typed is cut off", () => {
  const list = Array.from({ length: 40 }, (_, i) => `p${i}@example.test`);
  const all = list.join(", ");
  assert.ok(all.length > 320);
  const args = edited(draft(), email, draft().args, {
    to: { was: "ana@example.test", now: all },
  });
  assert.equal(args.to, all);
  assert.equal(lacks({ args }, email), "");
  assert.throws(
    () =>
      edited(draft(), email, draft().args, {
        subject: { was: "Friday", now: "x".repeat(1001) },
      }),
    /subject is too long/,
  );
});

test("a link goes to a web or email address, and nowhere else", () => {
  for (const [text, to] of [
    ["example.test", "https://example.test"],
    [" www.example.test/a?b=c#d ", "https://www.example.test/a?b=c#d"],
    ["http://example.test:8080", "http://example.test:8080"],
    ["ana@example.test", "mailto:ana@example.test"],
    ["mailto:ana@example.test", "mailto:ana@example.test"],
    ["https://example.test/(a)", "https://example.test/%28a%29"],
  ])
    assert.equal(linkTo(text), to);
  for (const text of [
    "",
    "Friday",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,x",
    "https://",
    "https://a b.test",
    'https://a.test/"x',
    "mailto:ana",
    "mailto:ana@example.test?bcc=leo@example.test",
  ])
    assert.equal(linkTo(text), undefined, text);
});

test("undo goes back one thing at a time, and never past someone else's words", () => {
  const all = new History({ body: "" });
  all.change("a", "type", 0);
  all.change("ab", "type", 100);
  all.change("**ab**", "", 200);
  all.change("**ab**c", "type", 300);
  all.change("**ab**cd", "type", 2000);
  const back = [];
  for (let e; (e = all.undo());) back.push(e.body);
  assert.deepEqual(back, ["**ab**c", "**ab**", "ab", ""]);
  assert.equal(all.redo()!.body, "ab");
  assert.equal(all.redo()!.body, "**ab**");
  // Something new ends what could be done again.
  all.change("x", "", 3000);
  assert.equal(all.redo(), undefined);
  assert.equal(all.undo()!.body, "**ab**");
  all.reset("Theirs");
  assert.equal(all.undo(), undefined);
});

test("a change on the card only counts for what was seen there", () => {
  const now = draft();
  const change = (edits: unknown, seen = now.args) =>
    edited(now, email, seen, edits);
  assert.deepEqual(change({ to: { was: "ana@example.test", now: "leo@" } }), {
    ...now.args,
    to: "leo@",
  });
  // A space more is kept, or it would jump while they type.
  assert.equal(
    change({ subject: { was: "Friday", now: "Friday " } }).subject,
    "Friday ",
  );
  assert.equal(
    change({ subject: { was: "Friday", now: "Hi\r\nBcc: x" } }).subject,
    "Hi Bcc: x",
  );
  assert.equal(
    change({ body: { was: body, now: "a\u202eb\r\nc" } }).body,
    "ab\nc",
  );
  assert.throws(
    () => change({ body: { was: "Something else", now: "x" } }),
    /changed somewhere else/,
  );
  // Both wrote the same, so nothing is lost.
  assert.deepEqual(change({ body: { was: "Other", now: body } }), now.args);
  for (const bad of [
    null,
    [],
    "x",
    { from: { was: "", now: "x" } },
    { thread_id: { was: "", now: "x" } },
    { constructor: { was: "", now: "x" } },
    { to: "leo@example.test" },
    { to: { now: "leo@example.test" } },
    { body: { was: body, now: "x".repeat(16001) } },
  ])
    assert.throws(() => change(bad), /couldn’t be read|too long/);
  // An answer keeps its thread. Only its address and its words can change.
  const reply = act("GMAIL_REPLY_TO_THREAD");
  assert.deepEqual(boxes(reply), {
    to: "recipient_email",
    cc: "cc",
    bcc: "bcc",
    body: "message_body",
  });
  // Outlook answers whoever wrote, so there is no To to change.
  assert.deepEqual(boxes(act("OUTLOOK_REPLY_EMAIL")), {
    cc: "cc_emails",
    bcc: "bcc_emails",
    body: "comment",
  });
});

test("half an email is kept, and doesn't go out", () => {
  const lack = (args: Draft["args"], action = email) =>
    lacks({ args: { ...draft().args, ...args } }, action);
  assert.equal(lack({}), "");
  assert.equal(lack({ to: "me" }), "");
  assert.match(lack({ to: "" }), /^Enter the address it goes to\.$/);
  assert.match(lack({ to: "leo@" }), /^Check this address/);
  assert.match(lack({ subject: " " }), /subject/);
  assert.match(lack({ body: "\n" }), /Write the email first/);
  assert.match(
    lack(
      { recipient_email: "me", message_body: "x" },
      act("GMAIL_REPLY_TO_THREAD"),
    ),
    /needs an @/,
  );
  assert.deepEqual(
    final({ args: { to: " Me ", subject: " Hi ", body: " x " } }, email),
    { to: "me", cc: "", bcc: "", subject: "Hi", body: " x " },
  );
});

test("a newer version keeps what the person changed", () => {
  const next = (args: Partial<Draft["args"]>, message = "Make it nicer") =>
    keeping(
      draft({
        written: draft().args,
        args: {
          to: "leo@example.test",
          subject: "Friday",
          body: body.replace("at ten", "at eleven"),
        },
      }),
      {
        action: email.slug,
        args: { ...draft().args, ...args } as Draft["args"],
      },
      email,
      message,
    );
  // The bot went by its own words again.
  let { args, kept } = next({ body: body.replace("Hi", "Dear") });
  assert.equal(args.to, "leo@example.test");
  assert.equal(
    args.body,
    "Dear Ana,\n\nSee you Friday at eleven.\n\nBest,\nSam",
  );
  assert.deepEqual(kept, ["to", "body"]);
  assert.deepEqual(next({ to: "" }).kept, ["to", "body"]);
  // It started from theirs, so there is nothing to put back.
  ({ args, kept } = next({
    to: "leo@example.test",
    body: "See you Friday at eleven!",
  }));
  assert.deepEqual([args.body, kept], ["See you Friday at eleven!", []]);
  // What it wrote anew was asked for, and so was going back.
  assert.equal(next({ to: "mia@example.test" }).args.to, "mia@example.test");
  assert.equal(
    next({}, "Send it to ana@example.test after all").args.to,
    "ana@example.test",
  );
  assert.deepEqual(next({}, "Put it back the way it was").kept, []);
  // An email nobody touched is the bot's.
  assert.deepEqual(
    keeping(draft(), { action: email.slug, args: { to: "x" } }, email, ""),
    { args: { to: "x" }, kept: [] },
  );
});

test("changed lines find their place, and nothing is written twice", () => {
  const first = "Hi Ana,\n\nOne.\n\nTwo.\n\nBest,\nSam";
  // Rewritten, added at the end and taken out.
  assert.equal(
    merged(first, first.replace("Two.", "Three."), first.replace("One", "1")),
    "Hi Ana,\n\n1.\n\nThree.\n\nBest,\nSam",
  );
  assert.equal(
    merged(first, first + "\nPS: Bring tea", first.replace("Hi", "Dear")),
    "Dear Ana,\n\nOne.\n\nTwo.\n\nBest,\nSam\nPS: Bring tea",
  );
  assert.equal(
    merged(first, first.replace("\n\nTwo.", ""), first.replace("Hi", "Dear")),
    "Dear Ana,\n\nOne.\n\nBest,\nSam",
  );
  // The bot has them already, or wrote all of it anew.
  const theirs = first + "\nPS: Bring tea";
  assert.equal(merged(first, theirs, theirs), theirs);
  assert.equal(merged(first, theirs, "Something new."), "Something new.");
  assert.equal(merged(first, theirs, first), theirs);
  // Nothing takes forever.
  const long = "a\n".repeat(8000);
  assert.equal(merged(long, long + "b", "c" + long), "c" + long);
});

test("a changed email is still the same one to its bot", () => {
  const theirs = draft({
    written: draft().args,
    args: { ...draft().args, subject: "This Friday" },
  });
  const next = draft({
    run: "second",
    args: { ...draft().args, body: "Shorter." },
  });
  assert.equal(older([theirs], next, email), theirs);
  const [entry] = JSON.parse(told([theirs], [email]).split("]\n")[1]);
  assert.equal(entry.subject, "This Friday");
  assert.deepEqual(entry.they_changed, ["subject"]);
});

// A card in the window, with Posse as a list of what it was asked.
function card(answer: (data: any) => Promise<any>) {
  const asked: any[] = [];
  const pen = new Pen(async (op, data) => {
    asked.push({ op, ...data });
    return answer(data);
  }, 5);
  pen.hear({ to: "ana@example.test", subject: "Friday", body }, 10);
  return { pen, asked };
}
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

test("what is typed is kept soon, and stays in front of older news", async () => {
  const { pen, asked } = card(async ({ edits }) => ({
    revision: 11,
    current: true,
    boxes: { subject: edits.subject.now },
  }));
  pen.type("subject", "Fri");
  pen.type("subject", "Sat");
  assert.equal(pen.read("subject"), "Sat");
  await wait(30);
  assert.deepEqual(asked, [
    {
      op: "edit",
      revision: 10,
      edits: { subject: { was: "Friday", now: "Sat" } },
    },
  ]);
  assert.equal(pen.revision, 11);
  assert.ok(!pen.unsaved);
  // The stream is still behind.
  pen.hear({ subject: "Friday" }, 10);
  assert.equal(pen.read("subject"), "Sat");
  // Back to how it was, which Posse has to hear too.
  pen.type("subject", "Friday");
  pen.hear({ subject: "Friday" }, 10);
  assert.deepEqual(pen.changes(), { subject: { was: "Sat", now: "Friday" } });
  await pen.save();
  assert.equal(asked.length, 2);
  // Now it is somebody else's turn.
  pen.hear({ subject: "Sunday" }, 12);
  assert.equal(pen.read("subject"), "Sunday");
});

test("a change of the mailbox in between is seen before anything is sent", async () => {
  const { pen } = card(async () => ({
    revision: 12,
    // Revision 11 is a new From address that this window hasn't shown yet.
    current: false,
    boxes: { body: "New" },
  }));
  pen.type("body", "New");
  await pen.save();
  assert.equal(pen.revision, 10, "it would count as seen");
  assert.equal(pen.read("body"), "New");
  pen.hear({ body: "New" }, 12);
  assert.equal(pen.revision, 12);
});

test("words that couldn't be kept stay, and say so", async () => {
  let fail: Error | undefined = new TypeError("fetch failed");
  const { pen, asked } = card(async ({ edits }) => {
    if (fail) throw fail;
    return { revision: 13, current: true, boxes: { body: edits.body.now } };
  });
  pen.type("body", "Mine");
  await pen.save();
  assert.match(pen.problem, /isn’t saved yet/);
  assert.equal(pen.read("body"), "Mine");
  // Another window changed the same words.
  fail = Error("This email was also changed somewhere else.");
  await pen.save();
  assert.match(pen.problem, /somewhere else/);
  pen.hear({ body: "Theirs" }, 12);
  assert.equal(pen.read("body"), "Mine");
  assert.deepEqual(pen.changes(), { body: { was: "Theirs", now: "Mine" } });
  fail = undefined;
  await pen.save();
  assert.equal(pen.problem, "");
  assert.ok(
    asked.every((a) => a.op === "edit"),
    "it did more than keep them",
  );
  await pen.settled();
});

test("words that were too long or came right before Discard aren't lost", async () => {
  const { pen, asked } = card(async ({ edits }) => ({
    revision: 11,
    current: true,
    boxes: Object.fromEntries(
      Object.entries(edits).map(([box, e]: any) => [box, e.now]),
    ),
  }));
  const long = "x".repeat(16001);
  pen.type("body", long);
  pen.type("subject", "Sat");
  await pen.save();
  assert.deepEqual(Object.keys(asked[0].edits), ["subject"]);
  assert.equal(pen.read("body"), long);
  assert.ok(pen.unsaved);
  // Nothing goes out for a discarded email.
  pen.rest(12);
  await pen.save();
  await wait(20);
  assert.equal(asked.length, 1);
  // Older news is about how it was before.
  pen.hear({ subject: "Friday", body }, 11);
  await pen.save();
  assert.equal(asked.length, 1);
  // It is back, and so are the words.
  pen.hear({ to: "ana@example.test", subject: "Sat", body }, 13);
  assert.equal(pen.read("body"), long);
  pen.type("body", "Short");
  await pen.save();
  assert.deepEqual(asked[1].edits, { body: { was: body, now: "Short" } });
});

test("typing goes on while the last words are being kept", async () => {
  let keep = (_: any) => {};
  const first = new Promise<any>((ok) => (keep = ok));
  let n = 0;
  const { pen, asked } = card(({ edits }) =>
    n++
      ? Promise.resolve({
          revision: 12,
          current: true,
          boxes: { body: edits.body.now },
        })
      : first,
  );
  pen.type("body", "One");
  const saved = pen.save();
  pen.type("body", "One two");
  keep({ revision: 11, current: true, boxes: { body: "One" } });
  await saved;
  assert.deepEqual(
    asked.map((a) => a.edits.body),
    [
      { was: body, now: "One" },
      { was: "One", now: "One two" },
    ],
  );
  assert.equal(pen.revision, 12);
});
