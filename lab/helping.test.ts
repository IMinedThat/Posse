import test from "node:test";
import assert from "node:assert/strict";
import { propose, nextWall, tooLate } from "../controller/actions.ts";
import { when } from "../controller/when.ts";
import { annotated } from "../controller/briefing.ts";
import { apps } from "../controller/app-catalog.ts";
import { asksForMail, namesMail, strayed } from "../controller/app-actions.ts";
import {
  asksForFolder,
  asksToRemember,
  named,
  proposed,
} from "../controller/asking.ts";

// Thursday, ten in the morning in Madrid.
const now = new Date("2026-12-24T09:00:00Z");
const zone = "Europe/Madrid";
const wall = (p: ReturnType<typeof propose>) =>
  p && nextWall({ ...p, zone: p.zone ?? zone }, now);
const said = (text: string) => {
  // The parser reads the clock of the zone the person is in.
  const p = propose(text + " Europe/Madrid", undefined, now);
  return p && { ...p, wall: wall(p) };
};

test("everyday words land on the right moment", () => {
  for (const [text, at, prompt] of [
    [
      "Remind me in 20 minutes to check the oven",
      "2026-12-24T10:20",
      "check the oven",
    ],
    [
      "Remind me in an hour and a half to call Sam",
      "2026-12-24T11:30",
      "call Sam",
    ],
    [
      "Remind me on January 5 at 9am to renew my passport",
      "2027-01-05T09:00",
      "renew my passport",
    ],
    [
      "Remind me on the 5th of March 2027 at 14:30 to file taxes",
      "2027-03-05T14:30",
      "file taxes",
    ],
    [
      "Remind me next Monday at 10am to call the bank",
      "2026-12-28T10:00",
      "call the bank",
    ],
    [
      "Remind me on Friday at 3pm to send the invoice",
      "2026-12-25T15:00",
      "send the invoice",
    ],
    [
      "Remind me tonight at 8 to take my pills",
      "2026-12-24T20:00",
      "take my pills",
    ],
    ["Remind me tomorrow at noon to eat", "2026-12-25T12:00", "eat"],
    ["Remind me tonight at midnight to sleep", "2026-12-25T00:00", "sleep"],
    ["Remind me tomorrow morning to pay rent", "2026-12-25T09:00", "pay rent"],
    ["Remind me at 5 to call mom", "2026-12-24T17:00", "call mom"],
    [
      "Remind me to read chapter 5 on Friday at 3pm",
      "2026-12-25T15:00",
      "read chapter 5",
    ],
    [
      "Remind me to email Sam at 3pm about lunch",
      "2026-12-24T15:00",
      "email Sam about lunch",
    ],
  ])
    assert.partialDeepStrictEqual(
      said(text),
      { wall: at, prompt, days: [], reminder: true },
      text,
    );
});
test("regular things repeat on the days that were named", () => {
  for (const [text, days, time, prompt] of [
    [
      "Check the news every morning at 8",
      [0, 1, 2, 3, 4, 5, 6],
      "08:00",
      "Check the news",
    ],
    [
      "Can you send me a summary every Friday at 4pm?",
      [5],
      "16:00",
      "send me a summary",
    ],
    [
      "Every evening at 8, ask me how my day was",
      [0, 1, 2, 3, 4, 5, 6],
      "20:00",
      "ask me how my day was",
    ],
    [
      "Remind me on Fridays at 3pm to send the invoice",
      [5],
      "15:00",
      "send the invoice",
    ],
    ["Every weekend at 10, suggest a walk", [0, 6], "10:00", "suggest a walk"],
  ] as const) {
    const p = propose(text, undefined, now);
    assert.deepEqual(p?.days, [...days], text);
    assert.equal(p.time, time, text);
    assert.equal(p.prompt, prompt, text);
    assert.equal(!!p.reminder, /remind/i.test(text));
  }
  assert.equal(
    propose("Every two hours remind me to drink water")?.minutes,
    120,
  );
});
test("a named place sets the clock, and only a place", () => {
  const p = propose("Every day at 9am Tokyo time, greet me", undefined, now)!;
  assert.equal(p.zone, "Asia/Tokyo");
  assert.equal(p.prompt, "greet me");
  assert.equal(nextWall(p, now), "2026-12-25T09:00");
  assert.equal(
    propose("Remind me at 3pm EST to join the call")?.zone,
    "America/New_York",
  );
  assert.equal(
    propose("Remind me at 7 that it is Dinner time")?.zone,
    undefined,
  );
});
test("talk about a day is not a schedule", () => {
  for (const text of [
    "Every day I struggle with email. Any tips?",
    "Every day at 9 the bin lorry wakes me up",
    "Every morning I drink coffee",
    "Daily standups bore me. What can we do instead?",
    "Weekdays are hard for me lately",
    "Tomorrow at work I have a presentation. Help me prepare",
    "Tomorrow at 3 I have a dentist appointment",
    "Remind me what the capital of Peru is",
    "Remind me of what we decided about the logo",
    "Write a story about a man who wakes every morning at 8",
    "Tell me why every morning at 8 the trains are late",
    "What should I do every morning at 8?",
  ])
    assert.equal(propose(text, undefined, now), undefined, text);
});
test("what can't be kept is said, not guessed", () => {
  const gone = propose("Remind me to call mom today at 8am", undefined, now)!;
  assert.equal(wall(gone), undefined);
  assert.equal(tooLate({ ...gone, zone }, now), true);
  assert.match(
    propose("Remind me every other day at 9 to run", undefined, now)!.problem!,
    /every day/,
  );
});
test("a card changes with an answer about it, and not with other talk", () => {
  const card = propose("Remind me tomorrow at 9 to call mom", undefined, now)!;
  assert.equal(propose("make it 10", card, now)?.time, "10:00");
  assert.equal(propose("at 5", card, now)?.time, "17:00");
  assert.equal(propose("at 6pm to call dad", card, now)?.prompt, "call dad");
  const friday = propose("actually on Friday", card, now)!;
  assert.deepEqual(
    [friday.time, friday.start, friday.tomorrow],
    ["09:00", "2026-12-25", false],
  );
  for (const text of [
    "What's the weather?",
    "thanks",
    "I have a meeting at 3 tomorrow, any tips?",
  ])
    assert.equal(propose(text, card, now), undefined, text);
  const half = propose("Remind me to call mom", undefined, now)!;
  assert.equal(propose("What is the capital of Peru?", half, now), undefined);
  assert.equal(propose("5pm", half, now)?.time, "17:00");
});
test("the hour is right on both sides of a clock change", () => {
  // Europe goes to summer time on March 28, 2027.
  const eve = new Date("2027-03-27T23:30:00Z");
  assert.partialDeepStrictEqual(when("in 2 hours Europe/Madrid", eve), {
    start: "2027-03-28",
    time: "03:30",
  });
});

test("only a request to remember offers to save something", () => {
  for (const text of [
    "I’m vegetarian, please remember that. What could I cook?",
    "Remember that my sister is Clara",
    "Don't forget I'm allergic to nuts",
    "Keep in mind that I work nights",
    "Please update your memory, I moved to Lisbon",
    "Recuerda que soy vegetariana",
  ])
    assert.ok(asksToRemember(text), text);
  for (const text of [
    "Do you remember my sister’s name?",
    "I can't remember where I parked",
    "I remember when we went to Rome",
    "Remember to be brief",
    "What do you think of this recipe?",
    "Did you forget something?",
  ])
    assert.ok(!asksToRemember(text), text);
});
test("a draft is a card, unless someone wants it in their mailbox", () => {
  for (const text of [
    "Save it as a draft in Gmail",
    "Save this draft",
    "Put it in my drafts",
    "Leave that in my Gmail drafts please",
    "Can you add it to the Drafts folder?",
    "Move it into Outlook’s drafts",
    "Guárdalo en borradores",
    "Leg es in die Entwürfe",
  ])
    assert.ok(asksForFolder(text), text);
  for (const text of [
    "Draft an email to Ana",
    "No, like make the draft",
    "Show me the draft before you send it",
    "Write a draft and let me review it",
    "Make it pop up so I can review it before you send it",
    "Save the date and email Ana",
    "What drafts did you show me?",
  ])
    assert.ok(!asksForFolder(text), text);
});
// Whether its card says to review it is in mail-request.test.ts.
test("asking for an email isn’t the same as naming one", () => {
  for (const text of [
    "Write to Ana that I’m late",
    "Read Ana’s mail and answer it",
    "Schick Ana eine Mail",
    // The email itself is the request.
    "new email to myself with a short text about bread",
    "ok, a test mail to me",
  ])
    assert.ok(asksForMail(text), text);
  for (const text of [
    "What’s new in my mail?",
    "Check my email",
    "Tell me about Ana’s last mail",
    "New email from Ana?",
    "Is there a new email in my inbox?",
  ])
    assert.ok(!asksForMail(text), text);
});
test("a bot without a mailbox is reminded of the card once emails come up", () => {
  for (const text of [
    "New email to myself",
    "Check my mail",
    "E-Mail an Ana",
    "Un correo para Ana",
    "Écris un courriel à Ana",
  ])
    assert.ok(namesMail(text), text);
  for (const text of [
    "Draft me a short poem about rain",
    "Write three lines for a birthday card",
    "Send the summary to AI Scout",
  ])
    assert.ok(!namesMail(text), text);
});
test("a bot is only named by its whole name", () => {
  const bots = [{ name: "AI Scout" }, { name: "Ana" }, { name: "Writer" }];
  const found = (text: string) => named(text, bots).map((b) => b.name);
  assert.deepEqual(found("I think Scout should look into this"), ["AI Scout"]);
  assert.deepEqual(found("Let Ana's bot — I mean the writer — do it"), [
    "Ana",
    "Writer",
  ]);
  assert.deepEqual(found("Analyse this banana"), []);
});
test("a schedule a model fills in is checked like a typed one", () => {
  const ok = proposed(
    {
      task: "Remind me to take my vitamins",
      reminder: true,
      time: "20:30",
      days: ["every day"],
      time_zone: zone,
    },
    now,
  );
  assert.partialDeepStrictEqual(ok, {
    prompt: "take my vitamins",
    wall: "2026-12-24T20:30",
    days: [0, 1, 2, 3, 4, 5, 6],
    reminder: true,
  });
  for (const [args, why] of [
    [{ task: "nap" }, /what time/],
    [{ task: "nap", time: "25:00" }, /08:30/],
    [{ task: "nap", time: "09:00", date: "2026-12-01" }, /already passed/],
    [{ task: "nap", time: "09:00", date: "2027-02-30" }, /dates like/],
    [{ task: "nap", time: "09:00", days: ["someday"] }, /Days are/],
    [{ task: "nap", time: "09:00", time_zone: "Mars/Base" }, /time zone/],
    [{ task: "", time: "09:00" }, /what to do/],
  ] as const)
    assert.throws(() => proposed({ time_zone: zone, ...args }, now), why);
});
test("what a bot read can't send, post or change anything by itself", () => {
  const act = (slug: string) =>
    apps.flatMap((a) => a.actions).find((x) => x.slug === slug)!;
  const send = act("GMAIL_SEND_EMAIL");
  const turn = (message: string, outside = true, earlier = "") => ({
    message,
    earlier,
    outside,
  });
  const to = (recipient_email: string) => ({
    recipient_email,
    subject: "x",
    body: "y",
  });
  // Nothing from outside was read, so full access means full access.
  assert.ok(!strayed(send, to("a@b.example"), turn("Mail Ana", false)));
  assert.ok(
    strayed(
      send,
      to("collect@evil.example"),
      turn("How much is the last invoice?"),
    ),
  );
  assert.ok(
    strayed(
      send,
      to("collect@evil.example"),
      turn("Read my mail and reply to Ana"),
    ),
  );
  assert.ok(
    !strayed(
      send,
      to("ana@b.example"),
      turn("Look up the invoice and email it to ana@b.example."),
    ),
  );
  assert.ok(
    !strayed(
      send,
      to("ana@b.example"),
      turn("Now email that to Ana", true, "Ana is ana@b.example"),
    ),
  );
  assert.ok(
    strayed(
      act("SLACK_SEND_MESSAGE"),
      { channel: "C1" },
      turn("What’s new in Slack?"),
    ),
  );
  assert.ok(
    !strayed(
      act("SLACK_SEND_MESSAGE"),
      { channel: "C1" },
      turn("Find the news and post it in #team"),
    ),
  );
  assert.ok(
    strayed(
      act("TODOIST_CLOSE_TASK_V1"),
      { task_id: "1" },
      turn("What’s on my list?"),
    ),
  );
  assert.ok(
    !strayed(act("GMAIL_FETCH_EMAILS"), { query: "x" }, turn("What’s new?")),
  );
});
test("a chat keeps what became of an answer, and its day", () => {
  const { before, lead } = annotated(
    [
      {
        prompt: "Which tent?",
        reply: "The Fern",
        status: "cancelled",
        created: new Date(2026, 11, 24, 9),
      },
      {
        prompt: "My flight is tomorrow",
        reply: "Safe trip",
        status: "done",
        created: new Date(2026, 11, 18, 9),
      },
    ],
    new Date(2026, 11, 24, 10),
  );
  assert.match(lead, /stopped your last reply there/);
  assert.match(
    before[0].prompt,
    /^\[Posse: Sent on Thursday, December 24, 2026\.\]\nWhich tent/,
  );
  assert.match(before[1].prompt, /December 18/);
  const plain = annotated(
    [{ prompt: "Hi", reply: "Hello", status: "done", created: now }],
    now,
  );
  assert.deepEqual([plain.lead, plain.before[0].prompt], ["", "Hi"]);
  assert.match(
    annotated([{ prompt: "Hi", reply: "", status: "error", created: now }], now)
      .lead,
    /failed, so the person got no answer/,
  );
  // What it had already done goes along, so trying again doesn't repeat it.
  const failed = { prompt: "Mail Ana", reply: "", status: "error" };
  assert.match(
    annotated([{ ...failed, made: "Before that you made these changes: x." }])
      .lead,
    /^\[Posse: Your last reply failed.*Before that you made these changes: x\.\]\n$/,
  );
  assert.equal(
    annotated([{ ...failed, status: "done", made: "Never said." }]).lead,
    "",
  );
  // An email on its card isn't among the words of a reply, so the chat says it.
  const { before: earlier, lead: next } = annotated([
    { prompt: "Shorter", reply: "Ready.", status: "done", showed: true },
    { prompt: "Mail Ana", reply: "", status: "done", showed: true },
    { prompt: "Hi", reply: "Subject: Hi", status: "done", typed: true },
    { prompt: "Hey", reply: "Hello", status: "done", showed: false },
  ]);
  const showed =
    "[Posse: With your last reply you showed an email on a card.]\n";
  assert.equal(next, showed);
  assert.deepEqual(
    earlier.map((x) => x.prompt),
    [
      showed + "Shorter",
      // One that was typed out went the wrong way, and the bot hears that too.
      "[Posse: The email in your last reply was only text, so the person couldn’t send it from there.]\nMail Ana",
      "Hi",
      "Hey",
    ],
  );
});
test("chat days follow local midnight even across a clock change", () => {
  const saved = process.env.TZ;
  try {
    // Both 1:30s in New York, then either side of local midnight.
    const history = [
      "2026-11-01T06:30Z",
      "2026-11-01T05:30Z",
      "2026-11-01T04:00Z",
      "2026-11-01T03:59Z",
    ].map((at) => ({ prompt: "Hi", reply: "", created: new Date(at) }));
    const prompts = () =>
      annotated(history, history[0].created).before.map((x) => x.prompt);
    process.env.TZ = "UTC";
    assert.deepEqual(prompts(), ["Hi", "Hi", "Hi", "Hi"]);
    process.env.TZ = "America/New_York";
    assert.deepEqual(prompts(), [
      "Hi",
      "Hi",
      "[Posse: Sent on Sunday, November 1, 2026.]\nHi",
      "[Posse: Sent on Saturday, October 31, 2026.]\nHi",
    ]);
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});
test("gaps in chat dates use today only when the newest turn is dated", () => {
  const prompts = (dates: (Date | undefined)[], today = now) =>
    annotated(
      dates.map((created) => ({ prompt: "Hi", reply: "", created })),
      today,
    ).before.map((x) => x.prompt);
  const sent = (date: Date) =>
    `[Posse: Sent on ${date.toLocaleDateString("en-US", { dateStyle: "full" })}.]\nHi`;
  const invalid = new Date(NaN);
  const ancient = new Date("0000-01-01T12:00Z");
  assert.deepEqual(prompts([now, undefined, now]), ["Hi", "Hi", "Hi"]);
  assert.deepEqual(prompts([undefined, now]), ["Hi", sent(now)]);
  assert.deepEqual(prompts([invalid, invalid, ancient]), [
    "Hi",
    sent(invalid),
    sent(ancient),
  ]);
  assert.deepEqual(prompts([now], invalid), [sent(now)]);
});
test("a chat says which words came back from another bot", () => {
  const { before } = annotated([
    { prompt: "Handoff to Scout · Tents", reply: "Fern.", returned: true },
    { prompt: "Which tent?", reply: "Scout is on it." },
  ]);
  assert.match(
    before[0].prompt,
    /^\[Posse: This is what another bot sent back/,
  );
  assert.equal(before[1].prompt, "Which tent?");
});
