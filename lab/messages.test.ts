import assert from "node:assert/strict";
import test from "node:test";
import { nextWall, propose } from "../controller/actions.ts";
import { begins } from "../controller/call-mail.ts";
import { clock, named } from "../controller/call-rules.ts";
import { delegation } from "../controller/delegation.ts";
import { email, keeping, outdated, type Draft } from "../controller/drafts.ts";
import { alike, words } from "../controller/relevance.ts";

test("email revisions preserve capitalization and spacing on the card", () => {
  const action = email.slug;
  const written = { to: "ana@example.test", subject: "US", body: "US\nBye" };
  const args = { to: "ANA@example.test", subject: "us", body: "us\nBye" };
  const next = { action, args: { ...written, body: "US\nBest" } };
  const revise = (message: string) =>
    keeping({ action, written, args }, next, email, message);
  assert.deepEqual(revise("Change the closing"), {
    args: { ...written, subject: "us", body: "us\nBest" },
    kept: ["subject", "body"],
  });
  assert.deepEqual(revise("Restore the original"), {
    args: next.args,
    kept: [],
  });
  const spaced = { ...written, subject: " US ", body: "  US\nBye\n" };
  assert.deepEqual(
    keeping(
      { action, written, args: spaced },
      { action, args: written },
      email,
      "",
    ),
    { args: spaced, kept: ["subject", "body"] },
  );
});

test("call titles require complete numeric references", () => {
  const said = "Order 123456 and ticket ZX98765";
  assert.equal(named("Order 12345", said), undefined);
  assert.equal(named("Order 123456", said), "Order 123456");
  assert.equal(named("Ticket ZX987", said), undefined);
  assert.equal(named("Ticket ZX98765", said), "Ticket ZX98765");
});

test("a single digit can distinguish otherwise identical tasks", () => {
  assert.ok(!alike("Write chapter 1", "Write chapter 2"));
  assert.ok(!alike("Write 2 articles.", "Write 3 articles."));
  assert.ok(!alike("Write 2 articles", "Write articles"));
  assert.ok(alike("Write 2 articles", "Please write 2 articles."));
  assert.deepEqual([...words("Write 2 articles")], ["write", "article"]);
});

test("relative reminders on calls can span more than one midnight", () => {
  const now = new Date(2026, 11, 31, 23, 30);
  for (const [delay, wall] of [
    ["48 hours", "2027-01-02T23:30"],
    ["1500 minutes", "2027-01-02T00:30"],
    ["one hour", "2027-01-01T00:30"],
  ]) {
    const said = clock(`Remind me in ${delay} to check the oven.`, now);
    const plan = propose(said, undefined, now);
    assert.ok(plan);
    assert.equal(nextWall(plan, now), wall, said);
    assert.equal(plan.prompt, "check the oven");
  }
});

test("contracted requests for email respect deferral and incoming mail", () => {
  for (const start of ["I'd like", "I’d like", "I would like"]) {
    const said = start + " an email to Ana.";
    assert.deepEqual(begins(said), { parts: [said], to: "Ana", about: false });
    assert.ok(begins("After the call, " + said)?.later);
    assert.equal(begins(start + " an email from Ana."), undefined);
    assert.equal(begins(start + " an email address."), undefined);
  }
});

test("a later reply does not supersede a discarded new email", () => {
  const gone: Draft = {
    id: "first",
    run: "one",
    step: 1,
    account: null,
    action: email.slug,
    args: { to: "ana@example.test", subject: "", body: "Hi" },
    state: "discarded",
    changed: new Date(1),
    created: new Date(1),
  };
  const later = { ...gone, id: "second", run: "two", created: new Date(2) };
  const reply = {
    ...later,
    action: "GMAIL_REPLY_TO_THREAD",
    args: {
      recipient_email: gone.args.to,
      thread_id: "thread",
      message_body: "Yes",
    },
  };
  assert.ok(!outdated(gone, [reply], email));
  assert.ok(outdated(gone, [reply, later], email));
});

test("ambiguous bot shorthands ask for clarification unless named directly", () => {
  for (const [full, short] of [
    ["AI Scout", "Scout"],
    ["Chief of Staff", "Chief"],
  ]) {
    const bots = [
      { id: "main", name: "Writer" },
      { id: "one", name: full },
      { id: "two", name: "@" + full },
    ];
    const said = `Ask ${short} to compare prices`;
    const ambiguous = delegation(said, "main", bots);
    assert.ok(ambiguous && "error" in ambiguous, said);
    bots.push({ id: "exact", name: short });
    assert.deepEqual(delegation(said, "main", bots), {
      steps: [{ bot: "exact", text: "compare prices", after: [] }],
    });
  }
});
