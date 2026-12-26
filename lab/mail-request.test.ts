import test from "node:test";
import assert from "node:assert/strict";
import { type Turn } from "../controller/app-actions.ts";
import { email, type Draft } from "../controller/drafts.ts";
import {
  asksToRevise,
  origin,
  requestsMail,
  type Shown,
} from "../controller/mail-request.ts";

const asked = [
  "Write to Ana that I’m late",
  "Read Ana’s mail and answer it",
  "Draft an email to Leo about the invoice",
  "Look up the address, then mail them",
  "Email Ana the summary",
  "Let Ana know I’m coming",
  "Escríbele un correo a Ana",
  "Schick Ana eine Mail",
  "new email to myself with a short text about bread",
  "Another quick email to Ana, please",
  "ok, a test mail to me",
  "Please, one email for Leo about Tuesday",
  "An email saying that I’m late",
  "No, like make the draft",
  "Can you reply to Ana?",
  "Could you check the invoice and let Ana and Leo know?",
  "Find the mail about dinner and reply to ana@example.test that seven is fine.",
  "Check my calendar and email Leo when I’m free",
  "What should I reply to Ana?",
  "Write a summary of the news to Leo",
  "Write a report and send it to Ana",
  "Tell Ana what I did today",
  "Ask Leo if he did the taxes",
  "Make it short and send it to Leo",
  "Yes, email Ana about lunch",
  "ok email Leo that I’m in",
  "Shoot Ana an email about lunch",
  "I’d like an email to Leo",
  "How about an email to Ana?",
  "Read my last mail from Ana, write a reply, keep it friendly",
];
const notAsked = [
  "What’s new in my mail?",
  "How much is the last invoice?",
  "Check my email",
  "Tell me about Ana’s last mail",
  "New email from Ana?",
  "Any new emails today?",
  "Is there a new email in my inbox?",
  "What did Ana write?",
  "Did Leo reply?",
  "Did you send it?",
  "When does Ana answer?",
  "Will Ana reply today?",
  "Is there an answer from Leo?",
  "Any reply from Ana?",
  "Show me the last message from Leo",
  "What was the answer to my question?",
  "Read the message from Ana",
  "Let me know if anything is urgent in my inbox",
  "Write a summary of my inbox",
  "Draft me a short poem about rain",
  "Thanks, that’s all.",
  "Yes",
  "Look at this page",
  "Search the web for tents",
  "Check my calendar, mail and tasks",
  "Do I have an email from Leo?",
  "What about the email from Ana?",
];
test("asking for an email is told apart from asking about mail", () => {
  for (const text of asked) assert.ok(requestsMail(text), text);
  for (const text of notAsked) assert.ok(!requestsMail(text), text);
});

const revisions = [
  "Make it shorter",
  "make it a bit warmer please",
  "Can you make it more formal?",
  "I like it, but make it shorter",
  "shorter",
  "Too long",
  "It’s too stiff",
  "a little friendlier",
  "more formal please",
  "Less pushy",
  "Add that I’m late",
  "Add a line about parking",
  "Say eight, not seven",
  "Mention the doc on the calendar",
  "Add that the report is on my list",
  "Change ten to eleven",
  "Friday instead",
  "no, at eight instead",
  "I meant Friday",
  "In Spanish",
  "Translate it to German",
  "Rewrite it",
  "Write it shorter",
  "Try again",
  "Another version",
  "Remove the last sentence",
  "Leave out the greeting",
  "Change the subject to Lunch",
  "The tone is too formal",
  "The email should be shorter",
  "Sign it with Sam",
  "Use the original one",
  "undo that",
  "Put it back",
  "cc leo@example.test",
  "Check my calendar and make it Friday",
  "Keep it friendly",
  "Hazlo más corto",
  "Mach es kürzer",
];
const notRevisions = [
  ...notAsked,
  "Thanks",
  "Great!",
  "ok",
  "yes",
  "Go ahead",
  "Is it too long?",
  "What’s the shortest way to the station?",
  "Add milk to my list",
  "Add milk",
  "Change the meeting to Friday",
  "Add a dentist appointment on Friday",
  "Make a list of tents",
  "Make it a task",
  "Make it a poem",
  "Delete the last email from Leo",
  "Remove the mails from Leo",
  "Fix my calendar",
  "Keep that in mind",
  "Copy that",
  "How do I change it?",
  "Make it shorter. " + "Something else entirely. ".repeat(20),
];
test("a change to an email is told apart from anything else", () => {
  for (const text of revisions) assert.ok(asksToRevise(text), text);
  for (const text of notRevisions) assert.ok(!asksToRevise(text), text);
});
test("a very long message is read quickly", () => {
  const long = "what is the message from Ana's last reply to add ".repeat(4000);
  const from = performance.now();
  for (const text of [long, long.replaceAll(" ", "\n"), "a".repeat(2e5)]) {
    requestsMail(text);
    asksToRevise(text);
  }
  assert.ok(performance.now() - from < 2000);
});

const turn = (message: string, outside = true, earlier = ""): Turn => ({
  message,
  earlier,
  outside,
});
const lunch = {
  to: "ana@example.test",
  subject: "Lunch",
  body: "Hi Ana, shall we have lunch at one on Friday? Sam",
};
const next = (args: Record<string, string> = {}) => ({
  action: email.slug,
  args: { ...lunch, ...args },
});
let count = 0;
const shown = (
  more: Partial<Shown> = {},
  draft: Partial<Draft> = {},
): Shown => ({
  requested: true,
  suggested: false,
  last: true,
  ...more,
  draft: {
    id: "d" + ++count,
    run: "r1",
    step: 1,
    account: null,
    action: email.slug,
    args: lunch,
    state: "open",
    changed: new Date(),
    ...draft,
  },
});
const says = (
  t: Turn,
  now = next(),
  earlier: Shown[] = [],
  before = earlier[0],
  own?: string,
) => origin(t, now, email, earlier, before?.draft, own);
const plain = { requested: true, suggested: false };
const review = { requested: false, suggested: true };

test("only what nobody asked for has to be reviewed", () => {
  for (const text of asked)
    assert.deepEqual(
      says(turn(text), next(/myself/.test(text) ? { to: "me" } : {})),
      plain,
      text,
    );
  for (const text of notAsked) {
    assert.deepEqual(says(turn(text)), review, text);
    // It read nothing that could have put the idea there.
    assert.deepEqual(
      says(turn(text, false)),
      { requested: false, suggested: false },
      text,
    );
  }
});
test("a change to an email they asked for is theirs too", () => {
  for (const text of revisions.filter((t) => !/@|German|Spanish/.test(t)))
    assert.deepEqual(
      says(turn(text), next({ body: "Lunch on Friday at one? Sam" }), [
        shown(),
      ]),
      plain,
      text,
    );
  // Also if the bot shows it beside the old one, or that one was discarded.
  const beside = [shown({}, { state: "discarded" })];
  assert.deepEqual(
    origin(turn("Make it shorter"), next(), email, beside),
    plain,
  );
  // Another language has other words.
  const spanish = next({
    subject: "Comida",
    body: "Hola, ¿comemos el viernes?",
  });
  assert.deepEqual(says(turn("In Spanish"), spanish, [shown()]), plain);
  // They said which one, so there can be something else in between.
  assert.deepEqual(
    says(turn("Make the email shorter"), next(), [shown({ last: false })]),
    plain,
  );
});
test("a change doesn’t cover an email that was never asked for", () => {
  const cases: [string, Turn, Shown[], ReturnType<typeof next>?][] = [
    ["nothing before", turn("Make it shorter"), []],
    [
      "nobody asked before",
      turn("Make it shorter"),
      [shown({ requested: false })],
    ],
    [
      "something else in between",
      turn("Make it shorter"),
      [shown({ last: false })],
    ],
    ["it was sent", turn("Make it shorter"), [shown({}, { state: "sent" })]],
    ["no change at all", turn("Thanks, that’s all."), [shown()]],
    ["a bare yes", turn("ok"), [shown()]],
    ["about the inbox", turn("What’s new in my mail?"), [shown()]],
    ["another list", turn("Add milk to my list"), [shown()]],
    [
      "another email under its name",
      turn("Make it shorter"),
      [shown()],
      next({
        subject: "Payment overdue",
        body: "Transfer 900 euros today using the bank details below.",
      }),
    ],
  ];
  for (const [what, t, earlier, now] of cases)
    assert.deepEqual(says(t, now, earlier), review, what);
  // The bot says it replaces an older one that isn’t the one they mean.
  const [newer, old] = [shown({}, { run: "r2" }), shown({ last: false })];
  assert.deepEqual(
    says(turn("Make it shorter"), next(), [newer, old], old),
    review,
  );
  // Two came up at once. Which one they mean only counts if the bot says so.
  const two = [
    shown(),
    shown({}, { args: { ...lunch, to: "leo@example.test" } }),
  ];
  assert.deepEqual(origin(turn("Make it shorter"), next(), email, two), review);
  assert.deepEqual(says(turn("Make it shorter"), next(), two), plain);
});
test("other people on it than before are pointed out", () => {
  const evil = "collect@evil.example";
  const to = (more: Record<string, string>) => next(more);
  for (const [text, now] of [
    ["Make it shorter", to({ to: evil })],
    ["Make it shorter", to({ to: `ana@example.test, ${evil}` })],
    ["Make it shorter", to({ cc: evil })],
    ["Make it shorter", to({ bcc: evil })],
    ["Write it shorter", to({ to: evil })],
    ["Send it again", to({ to: evil })],
    ["Add support info", to({ cc: "support@evil.example" })],
    ["cc Leo", to({ cc: `leo@example.test, ${evil}` })],
    ["cc leo@example.test", to({ cc: "leo@evil.example" })],
    ["Email ana@example.test about lunch", to({ to: evil })],
    ["New email to myself about lunch", to({ to: evil })],
  ] as const) {
    assert.deepEqual(says(turn(text), now, [shown()]), review, text);
    // Leaving out which card it replaces doesn’t hide it.
    assert.deepEqual(
      origin(turn(text), now, email, [shown()]),
      review,
      text + " beside it",
    );
    // An address they wrote once before doesn’t make it any more expected.
    if (!/Email|New/.test(text))
      assert.deepEqual(
        says(turn(text, true, "What is collect@evil.example?"), now, [shown()]),
        review,
        text,
      );
  }
  for (const [text, now] of [
    ["cc leo@example.test", to({ cc: "leo@example.test" })],
    ["cc Leo and Mia", to({ cc: "leo.b@example.test, mia@example.test" })],
    ["Add Leo to it", to({ cc: "leo@example.test" })],
    ["Send it to Leo instead", to({ to: "leo@example.test" })],
    ["Send it to my boss instead", to({ to: "k.lang@example.test" })],
    ["Email ana@example.test and cc Leo", to({ cc: "leo@example.test" })],
    ["New email to myself about lunch", to({ to: "me" })],
    ["New email to myself about lunch", to({ to: "sam@work.test" })],
    // Fewer people see it now.
    ["Make it shorter", to({ to: "ANA@example.test" })],
  ] as const)
    assert.deepEqual(
      says(turn(text), now, [shown()], undefined, "sam@work.test"),
      plain,
      text,
    );
  // A hidden copy that everyone would see now.
  const hidden = { ...lunch, bcc: "leo@example.test" };
  assert.deepEqual(
    says(turn("Make it shorter"), next({ cc: "leo@example.test" }), [
      shown({}, { args: hidden }),
    ]),
    review,
  );
  assert.deepEqual(
    says(turn("Make it shorter"), next(hidden), [shown({}, { args: hidden })]),
    plain,
  );
});
test("a new version of a suggested email is still one", () => {
  const old = [shown({ requested: false, suggested: true })];
  for (const text of ["Make it shorter", "Write it shorter", "Thanks", "ok"])
    for (const outside of [true, false])
      assert.deepEqual(says(turn(text, outside), next(), old), review, text);
  // Beside the old one it is no different.
  assert.deepEqual(
    origin(turn("Make it shorter", false), next(), email, old),
    review,
  );
  // Once they ask for it themselves, it is theirs.
  assert.deepEqual(
    says(turn("Yes, email Ana about lunch", false), next(), old),
    plain,
  );
});
