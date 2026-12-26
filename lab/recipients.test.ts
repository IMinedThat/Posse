import assert from "node:assert/strict";
import test from "node:test";
import type { AppAction } from "../controller/app-actions.ts";
import { apps } from "../controller/app-catalog.ts";
import { inputs } from "../controller/composio-api.ts";
import {
  addressed,
  edited,
  email,
  final,
  fitted,
  keeping,
  lacks,
  older,
  once,
  reviewed,
  told,
  unfinished,
  type Draft,
} from "../controller/drafts.ts";
import {
  envelope,
  pasted,
  people,
  sameEnvelope,
} from "../controller/recipients.ts";

const act = (slug: string) =>
  apps.flatMap((app) => app.actions).find((a) => a.slug === slug)!;
const gmail = act("GMAIL_SEND_EMAIL"),
  gmailReply = act("GMAIL_REPLY_TO_THREAD"),
  outlook = act("OUTLOOK_SEND_EMAIL"),
  outlookReply = act("OUTLOOK_REPLY_EMAIL");
const [ana, leo, mia, zoe, kim] = ["ana", "leo", "mia", "zoe", "kim"].map(
  (name) => name + "@example.test",
);
const words = { subject: "Lunch", body: "At ten." };
const draft = (args: Draft["args"], more: Partial<Draft> = {}): Draft => ({
  id: "a1b2c3d4-0000-4000-8000-000000000000",
  run: "first",
  step: 1,
  account: "work",
  action: email.slug,
  args: { ...words, ...args },
  state: "open",
  changed: new Date(2026, 11, 25),
  ...more,
});

test("everyone in a box is read the same way, and nobody is left out", () => {
  for (const [text, all] of [
    ["", []],
    [" , ;\n", []],
    [ana, [ana]],
    [`${ana}, ${leo}`, [ana, leo]],
    [`${ana};${leo}\r\n${mia},`, [ana, leo, mia]],
    [`${ana} ${leo}`, [ana, leo]],
    [`Ana <${ana}>, "Ruiz, Leo" <${leo}>`, [ana, leo]],
    [`mailto:${ana}`, [ana]],
    ["me, " + leo, ["me", leo]],
    // What isn't clearly an address is still in the list.
    ["Ana, " + leo, ["Ana", leo]],
    ["Ana Ruiz " + leo, ["Ana Ruiz " + leo]],
    ["leo@, " + ana, ["leo@", ana]],
    [`${leo} <${ana}>`, [`${leo} <${ana}>`]],
    [`mailto:${ana}?bcc=${leo}`, [`mailto:${ana}?bcc=${leo}`]],
    // A quote that never ends hides nobody.
    [`"Ana, ${ana}, ${leo}`, [`"Ana, ${ana}, ${leo}`]],
    [`Ana <${ana}, ${leo}`, [`Ana <${ana}, ${leo}`]],
  ] as const)
    assert.deepEqual(people(text), all, text);
  // Reading what was read changes nothing.
  const line = people(`Ana <${ana}>; Leo, ${mia}`).join(", ");
  assert.deepEqual(people(line), [ana, "Leo", mia]);
});

test("a list from another program is taken over whole", () => {
  assert.equal(
    pasted(`Ana <${ana}>; "Ruiz, Leo" <${leo}>\n`),
    `${ana}, ${leo}`,
  );
  assert.equal(pasted(`\u200b${ana}\ufeff`), ana);
  assert.equal(pasted(`Leo, ${ana}`), "Leo, " + ana);
  for (const text of ["", "Leo", "example.test", "leo@"])
    assert.equal(pasted(text), undefined);
});

test("each box says what is wrong, and with whom", () => {
  const lack = (args: Draft["args"]) => lacks(draft(args), email);
  assert.equal(lack({ to: ana }), "");
  assert.equal(lack({ to: `${ana}, me`, cc: leo, bcc: mia }), "");
  assert.match(lack({ to: "", cc: leo }), /^Enter the address/);
  assert.match(lack({ to: "leo@" }), /^Check this address/);
  assert.match(lack({ to: `${ana}, leo@` }), /^“leo@”: Check this address/);
  assert.match(lack({ to: ana, cc: `${leo}, Mia` }), /^“Mia”: /);
  assert.match(lack({ to: ana, bcc: "mia@" }), /^Check this address/);
  assert.match(lack({ to: `${ana}, l\u200beo@example.test` }), /invisible/);
  // The same person twice, however they are written.
  const doubles: Draft["args"][] = [
    { to: `${ana}, ANA@example.test` },
    { to: ana, cc: "Ana@Example.test" },
    { to: leo, cc: ana, bcc: ana },
    { to: "me", cc: "Me" },
  ];
  for (const twice of doubles)
    assert.match(lack(twice), /is on this email twice/, JSON.stringify(twice));
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => `p${i}@example.test`).join(", ");
  assert.equal(lack({ to: many(100) }), "");
  assert.match(lack({ to: many(60), bcc: many(101) }), /twice/);
  assert.match(lack({ to: ana, bcc: many(100) }), /100 people at most/);
  assert.match(lack({ to: ana, bcc: "x".repeat(4001) }), /too many addresses/);
});

test("Gmail and Outlook are asked for exactly those on the card", () => {
  const all = { to: `${ana}, ${leo}`, cc: mia, bcc: `${zoe}, ${kim}` };
  const sent = (action: AppAction, args: Draft["args"]) =>
    inputs(action, fitted(action, { ...words, ...args }));
  const text = {
    ...words,
    is_html: false,
  };
  assert.deepEqual(sent(gmail, all), {
    ...text,
    include_signature: false,
    recipient_email: ana,
    extra_recipients: [leo],
    cc: [mia],
    bcc: [zoe, kim],
  });
  assert.deepEqual(sent(outlook, all), {
    ...act("OUTLOOK_SEND_EMAIL").fixed,
    ...text,
    to: `${ana}, ${leo}`,
    cc_emails: [mia],
    bcc_emails: [zoe, kim],
  });
  // One address goes out the way it always did, without empty lists.
  assert.deepEqual(sent(gmail, { to: ana, cc: "", bcc: "" }), {
    ...text,
    include_signature: false,
    recipient_email: ana,
  });
  assert.deepEqual(sent(outlook, { to: ana }), {
    ...act("OUTLOOK_SEND_EMAIL").fixed,
    ...text,
    to: ana,
  });
  assert.deepEqual(
    inputs(outlookReply, {
      message_id: "m1",
      cc_emails: mia,
      bcc_emails: zoe,
      comment: "Yes",
    }),
    {
      message_id: "m1",
      cc_emails: [mia],
      bcc_emails: [zoe],
      comment: "Yes",
      is_html: false,
    },
  );
  // Read back from the request, they are the people the person reviewed.
  for (const action of [gmail, outlook])
    assert.ok(
      sameEnvelope(envelope(sent(action, all)), reviewed(draft(all), email)),
      action.slug,
    );
  // The own address stands where “me” is on the card.
  const me = "sam@example.test";
  assert.deepEqual(reviewed(draft({ to: `me, ${ana}` }), email, me).to, [
    me,
    ana,
  ]);
});

test("a request that differs from the card in anybody is noticed", () => {
  const card = reviewed(draft({ to: `${ana}, ${leo}`, bcc: zoe }), email);
  const good = {
    recipient_email: ana,
    extra_recipients: [leo],
    bcc: [zoe],
  };
  assert.ok(sameEnvelope(envelope(good), card));
  for (const bad of [
    { ...good, extra_recipients: undefined },
    { ...good, extra_recipients: [leo, kim] },
    { ...good, recipient_email: `${ana},${kim}` },
    { ...good, bcc: undefined },
    // A hidden copy that everybody would see.
    { ...good, bcc: undefined, cc: [zoe] },
    { ...good, cc: [kim] },
    { ...good, cc_emails: [kim] },
    { ...good, bcc: undefined, blind: [zoe] },
    { ...good, recipient_email: leo, extra_recipients: [ana] },
  ])
    assert.ok(!sameEnvelope(envelope(bad), card), JSON.stringify(bad));
});

test("a mailbox without a box for somebody sends nothing", () => {
  const narrow = act("GMAIL_CREATE_EMAIL_DRAFT");
  assert.ok(fitted(narrow, { ...words, to: ana, cc: "", bcc: "" }));
  assert.throws(
    () => fitted(narrow, { ...words, to: ana, cc: leo }),
    /can’t send an email with Cc, so nothing was sent/,
  );
  assert.throws(
    () => fitted(narrow, { ...words, to: ana, bcc: leo }),
    /with Bcc, so nothing/,
  );
  assert.throws(() => fitted(gmail, { ...words, to: ana, reply_to: leo }));
  assert.throws(() => fitted(gmail, { ...words, to: ana, constructor: "x" }));
  // A list doesn't get past the boxes that hold one address either.
  assert.throws(() =>
    inputs(narrow, { ...words, recipient_email: `${ana}, ${leo}` }),
  );
});

test("what is typed into Cc and Bcc is kept, and stays where it was typed", () => {
  const now = draft({ to: ana });
  const next = edited(now, email, now.args, {
    cc: { was: "", now: `${leo}\n${mia}` },
    bcc: { was: "", now: "zoe@" },
  });
  assert.equal(next.cc, `${leo}, ${mia}`);
  assert.equal(next.bcc, "zoe@");
  assert.equal(next.to, ana);
  assert.throws(
    () => edited(now, email, now.args, { cc: { was: leo, now: mia } }),
    /changed somewhere else/,
  );
  // Outlook has no To for an answer, so nobody can be put in there.
  const args = { message_id: "m1", comment: "Yes" };
  const answer = { ...now, action: outlookReply.slug, args };
  assert.throws(
    () => edited(answer, outlookReply, {}, { to: { was: "", now: leo } }),
    /couldn’t be read/,
  );
  assert.deepEqual(
    edited(answer, outlookReply, {}, { bcc: { was: "", now: leo } }),
    { ...args, bcc_emails: leo },
  );
  // Send takes the names off, and leaves nobody out.
  assert.deepEqual(
    final(draft({ to: ` Ana <${ana}>;Me `, cc: `${leo},`, bcc: "Zoe" }), email),
    { ...words, to: `${ana}, me`, cc: leo, bcc: "Zoe" },
  );
});

test("a newer version keeps whom the person added and took out", () => {
  const next = (
    first: Draft["args"],
    theirs: Draft["args"],
    now: Draft["args"],
    message = "Shorter",
  ) => {
    const { args } = keeping(
      draft(theirs, { written: draft(first).args }),
      { action: email.slug, args: { ...words, ...now } },
      email,
      message,
    );
    return [args.to, args.cc, args.bcc];
  };
  const first = { to: `${ana}, ${leo}`, cc: "", bcc: "" };
  const theirs = { to: `${ana}, ${mia}`, cc: "", bcc: zoe };
  // It went by its own list, or by none.
  assert.deepEqual(next(first, theirs, first), [`${ana}, ${mia}`, "", zoe]);
  assert.deepEqual(next(first, theirs, {}), [`${ana}, ${mia}`, undefined, zoe]);
  // It added somebody to its own list.
  assert.deepEqual(
    next(first, theirs, { ...first, to: `${ana}, ${leo}, ${kim}` }),
    [`${ana}, ${kim}, ${mia}`, "", zoe],
  );
  // They asked for somebody they had taken out.
  assert.equal(
    next(first, theirs, first, `Send it to ${leo} too`)[0]!.includes(leo),
    true,
  );
});

test("the same person stands on a card once", () => {
  assert.deepEqual(
    once({ to: [ana, `Ana@Example.test, ${leo}`], cc: [leo, mia], bcc: [ana] }),
    { to: `${ana}, ${leo}`, cc: mia },
  );
  assert.deepEqual(
    unfinished(draft({ to: `${ana}, leo@`, bcc: "Zoe" }), email),
    ["leo@", "Zoe"],
  );
});

test("another version is found by who it goes to, in any order", () => {
  const was = draft({ to: `${ana}, ${leo}`, cc: mia });
  const next = draft({ to: `${leo}, ${ana}` }, { run: "second" });
  assert.equal(older([was], next, email), was);
  const other = draft({ to: `${leo}, ${kim}` }, { run: "second" });
  assert.equal(older([was], other, email), undefined);
});

test("everyone an answer goes to was named in the chat", () => {
  const chat = JSON.stringify([`Tell ${ana}, copy to ${leo}`, "18c2f"]);
  const args = { thread_id: "18c2f", recipient_email: ana, message_body: "y" };
  assert.ok(addressed(gmailReply, args, chat));
  assert.ok(addressed(gmailReply, { ...args, cc: leo }, chat));
  for (const more of [
    { cc: `${leo}, ${kim}` },
    { bcc: kim },
    { recipient_email: `${ana}, ${kim}` },
    { recipient_email: "" },
  ])
    assert.ok(!addressed(gmailReply, { ...args, ...more }, chat));
});

test("a bot isn't told whom the person gave a hidden copy", () => {
  const read = (d: Draft) => {
    const text = told([d], [email]);
    return { text, about: JSON.parse(text.split("]\n")[1])[0] };
  };
  const written = draft({ to: ana, bcc: "" }).args;
  const theirs = read(draft({ to: ana, bcc: `${zoe}, ${kim}` }, { written }));
  assert.ok(!theirs.text.includes(zoe) && !theirs.text.includes(kim));
  assert.match(theirs.about.hidden_copies, /to 2\./);
  assert.deepEqual(theirs.about.they_changed, ["bcc"]);
  assert.equal(theirs.about.to, ana);
  // What it wrote there itself it knows.
  assert.equal(read(draft({ to: ana, bcc: zoe })).about.bcc, zoe);
});
