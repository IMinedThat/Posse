import assert from "node:assert/strict";
import test from "node:test";
import { apps } from "../controller/app-catalog.ts";
import { annotated, introduction, mailNote } from "../controller/briefing.ts";
import { email, type Draft } from "../controller/drafts.ts";
import { called, emailOutcome, naming } from "../controller/email-outcome.ts";
import type { Tool } from "../controller/inference.ts";
import {
  acknowledged,
  type Called,
  type Outcome,
} from "../controller/outcomes.ts";
import type { State, Step } from "../controller/steps.ts";
import { closing } from "../ui/changes.ts";
import { absorb, blank, type Row } from "../ui/thread.ts";

const step = (outcome?: Outcome, more: Partial<Step> = {}): Step => ({
  n: 1,
  title: "Send email",
  service: "Gmail",
  write: true,
  state: "done",
  outcome,
  ...more,
});
const essay = {
  to: "me",
  subject: "Why cheese matters",
  body: "Cheese is old.",
};
const cheese: Called = { what: "the cheese essay" };
// What the chat says after one email.
const says = (
  args: Record<string, unknown>,
  name: Called = {},
  written?: Record<string, unknown> | null,
  own?: string,
) =>
  acknowledged([
    step(
      emailOutcome(
        { args, written } as Pick<Draft, "args" | "written">,
        email,
        name,
        own,
      ),
    ),
  ]);

test("a sent email is named the way the conversation did", () => {
  assert.equal(says(essay, cheese), "Sent the cheese essay to yourself.");
  const ana = { ...essay, to: "ana@example.test" };
  assert.equal(
    says(ana, { ...cheese, who: "Ana" }),
    "Sent the cheese essay to Ana.",
  );
  // The card says the address already, so it isn’t repeated.
  assert.equal(says(ana, cheese), "Sent the cheese essay.");
  assert.equal(says(ana), "Sent “Why cheese matters”.");
  // Nothing is said twice.
  assert.equal(
    says(ana, { what: "your note to Ana", who: "Ana" }),
    "Sent your note to Ana.",
  );
  // Their own address is them too, also with other people next to it.
  const own = "sam@work.test";
  assert.equal(
    says({ ...essay, to: "Sam@Work.test" }, cheese, null, own),
    "Sent the cheese essay to yourself.",
  );
  assert.equal(
    says({ ...essay, subject: "  " }),
    "Sent the email to yourself.",
  );
  assert.match(
    says({ ...ana, subject: "Long ".repeat(40) }),
    /^Sent “.{40,60}…”\.$/,
  );
});

test("an answer has no subject, so it is an answer", () => {
  const action = apps
    .flatMap((app) => app.actions)
    .find((a) => a.slug === "GMAIL_REPLY_TO_THREAD")!;
  const args = {
    thread_id: "18c2f",
    recipient_email: "ana@example.test",
    message_body: "Ten works.",
  };
  const outcome = emailOutcome({ args }, action);
  assert.equal(acknowledged([step(outcome)]), "Sent your reply.");
  assert.doesNotMatch(JSON.stringify(outcome), /18c2f|example/);
});

test("the words that went out count, and not the ones the bot had", () => {
  const wine = {
    ...essay,
    subject: "Why wine matters",
    body: "Wine is old.",
  };
  assert.equal(
    says(wine, cheese, essay),
    "Sent “Why wine matters” to yourself.",
  );
  // A typo they fixed changes nothing about what it is.
  assert.equal(
    says({ ...essay, body: "Cheese is very old." }, cheese, essay),
    "Sent the cheese essay to yourself.",
  );
  // Nothing in the new words shows that it is still that invitation.
  assert.equal(
    says(
      { ...essay, subject: "Rent", body: "It is late." },
      { what: "the birthday invitation" },
      { ...essay, subject: "Party", body: "Come over." },
    ),
    "Sent “Rent” to yourself.",
  );
  // Another address may be somebody else.
  const ana = { ...essay, to: "ana@example.test" };
  assert.equal(
    says({ ...ana, to: "leo@example.test" }, { ...cheese, who: "Ana" }, ana),
    "Sent the cheese essay.",
  );
});

test("several people are counted, and nobody in Bcc shows up", () => {
  const many = {
    ...essay,
    to: "ana@example.test, Leo <leo@example.test>",
    cc: "mia@example.test",
  };
  assert.equal(says(many, cheese), "Sent the cheese essay to 3 people.");
  assert.equal(
    says(many, { ...cheese, who: "Ana, Leo and Mia" }),
    "Sent the cheese essay to Ana, Leo and Mia.",
  );
  assert.equal(
    says({ ...many, to: ["ana@example.test"], cc: [] }, cheese),
    "Sent the cheese essay.",
  );
  // With someone hidden, neither a number nor a name can give them away.
  for (const bcc of ["zoe.ruiz@example.test", ["zoe.ruiz@example.test"]]) {
    const secret = { ...many, bcc };
    for (const name of [
      cheese,
      { ...cheese, who: "Zoe" },
      { ...cheese, who: "Ana, Leo and Mia" },
    ])
      assert.equal(says(secret, name), "Sent the cheese essay.");
    assert.equal(
      says(secret, { what: "the cheese essay for Zoe" }),
      "Sent “Why cheese matters”.",
    );
  }
  // One more in Cc changes who it went to.
  assert.equal(
    says(many, { ...cheese, who: "Ana and Leo" }, { ...many, cc: "" }),
    "Sent the cheese essay to 3 people.",
  );
});

test("only a few plain words can be what a bot called it", () => {
  const said = "Write my sister Ana the essay about cheese";
  assert.deepEqual(called("The cheese essay.", "your sister", said), {
    what: "the cheese essay",
    who: "your sister",
  });
  for (const what of [
    "cheese essay",
    "el ensayo de queso",
    "the essay ana@example.test asked for",
    "the essay at evil.example.com",
    "the essay. Ana will answer soon",
    "the essay that was delivered",
    "the essay Ana will love",
    "the “cheese” essay\nSent",
    "the **cheese** essay",
    "the " + "very ".repeat(12) + "long essay",
    7,
    undefined,
  ])
    assert.deepEqual(called(what, "", said), {}, String(what));
  // A name nobody used was made up, or read somewhere.
  for (const who of ["Leo", "Ana and Leo", "ana@example.test", "your", null])
    assert.deepEqual(called("", who, said), {}, String(who));
});

test("the tool never hears what the bot called it", async () => {
  const heard: unknown[] = [];
  const tool: Tool = {
    name: "SHOW_EMAIL_DRAFT",
    description: "",
    service: "Email",
    shows: true,
    parameters: {
      type: "object",
      properties: { to: { type: "string" } },
      required: ["to"],
    },
    about: (args) => (heard.push(args), { title: "Send email", write: true }),
    run: async (args) => (heard.push(args), "ok"),
  };
  const asks = naming(tool, () => "For Ana");
  assert.deepEqual(asks.parameters.required, ["to"]);
  assert.deepEqual(Object.keys(asks.parameters.properties), [
    "to",
    "called",
    "called_who",
  ]);
  assert.deepEqual(Object.keys(tool.parameters.properties), ["to"]);
  const given = { to: "me", called: "the essay", called_who: "Ana" };
  assert.deepEqual(asks.about(given), {
    title: "Send email",
    write: true,
    called: { what: "the essay", who: "Ana" },
  });
  assert.deepEqual(asks.about({ to: "me" }), {
    title: "Send email",
    write: true,
  });
  await asks.run(given, new AbortController().signal);
  assert.deepEqual(heard, [{ to: "me" }, { to: "me" }, { to: "me" }]);
});

test("several of them are one short message", () => {
  const sent = (what: string, who?: string, n = 1) =>
    step({ did: "Sent", thing: "email", what, ...(who && { who }) }, { n });
  assert.equal(
    acknowledged([sent("the invite", "Ana"), sent("the agenda", "Leo", 2)]),
    "Sent the invite to Ana and the agenda to Leo.",
  );
  assert.equal(
    acknowledged([sent("the invite"), sent("the invite", "", 2)]),
    "Sent 2 emails.",
  );
  assert.equal(
    acknowledged([1, 2, 3, 4].map((n) => sent("the note " + n, "", n))),
    "Sent 4 emails.",
  );
  // Whatever comes next says its own word.
  assert.equal(
    acknowledged([
      sent("the invite"),
      step({ did: "Created", thing: "event", what: "the lunch" }, { n: 2 }),
    ]),
    "Sent the invite. Created the lunch.",
  );
});

test("only a confirmed success is announced", () => {
  const outcome = emailOutcome({ args: essay }, email, cheese);
  const others: State[] = [
    "going",
    "asks",
    "draft",
    "sending",
    "sent",
    "failed",
    "unsure",
    "declined",
    "late",
    "over",
    "replaced",
  ];
  for (const state of others) {
    assert.equal(acknowledged([step(undefined, { state })]), "", state);
    assert.equal(acknowledged([step(outcome, { state })]), "", state);
  }
  // Emails from before this was there stay as they were.
  assert.equal(acknowledged([step()]), "");
  assert.equal(acknowledged(), "");
  // What nobody can confirm has its own line instead.
  assert.match(
    closing([step(undefined, { state: "unsure" })], "done", "").text,
    /^Check Gmail before you try again/,
  );
  assert.equal(closing([step(outcome)], "done", "completed").text, "");
});

test("reading the same chat again says it once", () => {
  const outcome = emailOutcome({ args: essay }, email, cheese);
  let seq = 0;
  const row = (run: string, kind: string, value: unknown = ""): Row => ({
    seq: ++seq,
    run,
    kind,
    value: typeof value === "string" ? value : JSON.stringify(value),
  });
  const card = (state: State, more = {}) => ({ n: 1, state, ...more });
  const rows = [
    row("a", "user", "An essay about cheese, to me"),
    row("a", "step", card("going", { title: "Send email", called: cheese })),
    row("a", "step", card("draft")),
    row("a", "text", "It is about old cheese."),
    row("a", "done"),
    row("b", "user", "Thanks"),
    row("b", "text", "Any time."),
    row("b", "done"),
    // They discarded it, brought it back and sent it, much later.
    row("a", "step", card("declined")),
    row("a", "step", card("draft")),
    row("a", "step", card("sending")),
    row("a", "step", card("done", { outcome })),
  ];
  const whole = absorb(blank, rows);
  let parts = blank;
  for (const r of rows) parts = absorb(parts, [r]);
  // The stream starts over after a restart.
  assert.deepEqual(absorb(blank, rows), whole);
  assert.deepEqual(parts, whole);
  const [first, second] = whole.messages;
  assert.equal(acknowledged(first.steps), "Sent the cheese essay to yourself.");
  assert.equal(first.text, "It is about old cheese.");
  assert.equal(acknowledged(second.steps), "");
  // Nobody has to open the chat again for it.
  assert.equal(whole.settled, seq);
});

test("a bot knows that the chat already said it", () => {
  const sent = { prompt: "Mail me", reply: "Here.", status: "done" };
  const note = (more: object) => annotated([{ ...sent, ...more }]).lead;
  assert.match(note({ showed: true, sent: true }), /went out since.*don’t ann/);
  assert.doesNotMatch(note({ showed: true, sent: false }), /went out/);
  assert.equal(note({}), "");
});

test("no bot says that writing an email takes access", () => {
  const base = {
    auth: "chatgpt",
    model: "gpt-6.2-sol",
    identity: { name: "Chief", instructions: "", memory: "" },
    web: true,
    library: false,
    restricted: false,
    side: false,
    facts: "",
  };
  const without = introduction({ ...base, mail: true });
  assert.match(without, /That is only for reading and never for writing one/);
  assert.match(
    without,
    /want to answer an email you can’t see, show a new one/,
  );
  // What it may do and what the person set up never sends anything.
  assert.match(without, /Nothing else does: not full access, not a rule/);
  assert.match(without, /Posse says so in the chat by itself/);
  assert.match(without, /don’t offer to watch for an answer/);
  for (const mailbox of [false, true])
    assert.match(mailNote(mailbox), /needs no mailbox and no access/);
  // It says how many people one email can go to by what its card takes.
  const several = introduction({ ...base, mail: true, several: true });
  assert.match(several, /can go to several people, with Cc and Bcc/);
  assert.match(several, /never name anyone in Bcc/);
  assert.doesNotMatch(several, /One email goes to one address/);
  assert.match(without, /One email goes to one address/);
  // Where there are no cards, it is text, and that takes no access either.
  for (const other of [{ side: true }, { restricted: true }])
    assert.match(
      introduction({ ...base, ...other }),
      /write it in your message\. That needs no mailbox/,
    );
  assert.match(
    introduction({ ...base, auth: "api-key", web: false }),
    /Never say that you need access to an account/,
  );
  // A new bot’s hello and the small models here hear nothing about it.
  for (const other of [
    { restricted: true, web: false },
    { auth: "none", web: false },
  ])
    assert.doesNotMatch(introduction({ ...base, ...other }), /email/);
});
