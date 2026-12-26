import test from "node:test";
import assert from "node:assert/strict";
import { apps } from "../controller/app-catalog.ts";
import type { AppAction } from "../controller/app-actions.ts";
import { email } from "../controller/drafts.ts";
import {
  canonical,
  isMailAction,
  mailContent,
  noRules,
  reaches,
  recipientsOf,
  refusal,
  type MailRule,
} from "../controller/mail-permissions.ts";

const mailActions = [email, ...apps.flatMap((a) => a.actions)].filter(
  isMailAction,
);
const named = (slug: string) => mailActions.find((a) => a.slug === slug)!;
const rule = (kind: MailRule["kind"], address: string): MailRule => ({
  id: address,
  kind,
  address,
});
// A mail action with every way to reach someone.
const wide: AppAction = {
  slug: "TEST_SEND",
  title: "Send email",
  write: true,
  draft: "SHOW_EMAIL_DRAFT",
  fields: { to: "To", cc: "Cc", bcc: "Bcc", subject: "Subject", body: "Text" },
  fixed: {},
};
const letter = {
  to: "ana@example.test",
  subject: "x@y.test",
  body: "leo@b.test",
};

test("every box of a mail action is known as an address or as content", () => {
  assert.ok(mailActions.length >= 7);
  for (const action of mailActions) {
    for (const key of Object.keys(action.fields))
      assert.notEqual(
        reaches(action, key),
        mailContent.has(key),
        `${action.slug}.${key} has to be one of the two`,
      );
    // Nobody can be reached behind the person's back.
    for (const key of Object.keys(action.fixed))
      assert.ok(!reaches({ ...action, fields: { [key]: key } }, key), key);
  }
  for (const key of [
    "cc",
    "bcc",
    "to_recipients",
    "ccRecipients",
    "extra_recipients",
    "bcc_emails",
  ])
    assert.ok(reaches({ ...wide, fields: { [key]: "" } }, key), key);
});
test("everyone an email reaches counts, in whatever box", () => {
  const all = (more: object, own?: string) =>
    recipientsOf(wide, { ...letter, ...more }, own);
  // Words in the subject or text are nobody it goes to.
  assert.deepEqual(all({}), { all: ["ana@example.test"] });
  assert.deepEqual(
    all({
      cc: 'Leo <LEO@Example.test>; "Doe, Mia" <mia@example.test>',
      bcc: ["ANA@example.test", "sam@bücher.test\nzoe@example.test"],
    }),
    {
      all: [
        "ana@example.test",
        "leo@example.test",
        "mia@example.test",
        "sam@xn--bcher-kva.test",
        "zoe@example.test",
      ],
    },
  );
  assert.equal(all({ bcc: "ana@" }).unclear, "unread");
  assert.equal(all({ cc: [{ address: "a@b.test" }] }).unclear, "unread");
  assert.equal(all({ to: "me" }).unclear, "self");
  assert.deepEqual(all({ to: "me" }, "Sam@work.test"), {
    all: ["sam@work.test"],
  });
  assert.equal(
    recipientsOf(named("OUTLOOK_REPLY_EMAIL"), { message_id: "1" }).unclear,
    "hidden",
  );
  // A box for copies says nothing about who the answer itself goes to.
  const reply = named("OUTLOOK_REPLY_EMAIL");
  assert.deepEqual(
    recipientsOf(
      { ...reply, fields: { ...reply.fields, cc_emails: "Cc" } },
      { message_id: "1", cc_emails: "ana@example.test" },
    ),
    { all: ["ana@example.test"], unclear: "hidden" },
  );
  assert.deepEqual(
    recipientsOf(named("GMAIL_REPLY_TO_THREAD"), {
      thread_id: "1",
      recipient_email: "ana@example.test",
    }),
    { all: ["ana@example.test"] },
  );
  assert.equal(canonical(" Ana@BÜCHER.test "), "ana@xn--bcher-kva.test");
});
test("without a rule nothing is refused", () => {
  for (const reach of [
    { all: ["ana@example.test"] },
    { all: [], unclear: "hidden" as const },
    { all: [], unclear: "unread" as const },
  ])
    assert.equal(refusal(noRules, reach, true), "");
});
test("one blocked person among several stops all of it, also in Bcc", () => {
  const rules = {
    only: false,
    rules: [
      rule("blocked", "leo@example.test"),
      rule("trusted", "ana@example.test"),
    ],
  };
  const say = (more: object, person = true) =>
    refusal(rules, recipientsOf(wide, { ...letter, ...more }), person);
  assert.equal(say({}), "");
  // Someone who is neither trusted nor blocked is fine without the limit.
  assert.equal(say({ cc: "mia@example.test" }), "");
  for (const more of [
    { to: "Leo@Example.test" },
    { cc: "mia@example.test, leo@example.test" },
    { bcc: "Leo <leo@example.test>" },
  ])
    assert.match(say(more), /^leo@example.test is blocked.*Nothing was sent/);
  // An address nobody can read could be the blocked one.
  assert.match(say({ bcc: "leo at example" }), /Not every address/);
  assert.match(say({ bcc: "leo@example.test" }, false), /Tell them in one/);
});
test("the limit takes trust in everyone, and trust alone does nothing", () => {
  const trusted = [rule("trusted", "ana@example.test")];
  const say = (only: boolean, more: object, rules = trusted) =>
    refusal({ only, rules }, recipientsOf(wide, { ...letter, ...more }), true);
  assert.equal(say(true, {}), "");
  assert.match(
    say(true, { bcc: "leo@example.test" }),
    /leo@example.test isn’t trusted/,
  );
  assert.match(
    say(true, { cc: "leo@example.test", bcc: "mia@example.test" }),
    /leo@example.test and mia@example.test aren’t trusted/,
  );
  assert.match(say(true, {}, []), /isn’t trusted/);
  assert.equal(say(false, { bcc: "leo@example.test" }), "");
  // Only the same address, not a part of one or its whole server.
  assert.match(
    say(true, { to: "ana@example.test.evil.test" }),
    /isn’t trusted/,
  );
  assert.match(say(true, { to: "x.ana@example.test" }), /isn’t trusted/);
  assert.match(
    refusal(
      { only: true, rules: trusted },
      { all: [], unclear: "hidden" },
      true,
    ),
    /doesn’t say who/,
  );
});
