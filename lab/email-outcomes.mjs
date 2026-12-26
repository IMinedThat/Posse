import assert from "node:assert/strict";
import { query } from "./engine.mjs";
import { bench, offered, until } from "./managed-apps.mjs";

// After a card said “Sent”, the last thing in the chat was still what the bot
// had said about the draft. Now the chat says what went out, once the service
// confirmed it and never before. No model is asked for that.
export async function emailOutcomes({
  page,
  request,
  path,
  origin,
  fixture,
  start,
  stop,
}) {
  const { provider, plan } = fixture;
  const { shot, apps, newest, connect, answers, level, ask } = bench({
    page,
    request,
    path,
    fixture,
    name: "email-outcomes",
  });
  await apps("key", { key: provider.key });
  const work = await connect("gmail", "Work", "sam@work.test");
  const [remote] = newest();
  await answers();
  await level("full", work);
  await page.locator(".row", { hasText: "AI Scout" }).click();
  const mail = (more) => ({
    use: "SHOW_EMAIL_DRAFT",
    args: {
      to: "me",
      subject: "Why cheese matters",
      body: "Cheese is old.",
      called: "the cheese essay",
      ...more,
    },
  });
  const sent = () => provider.ran.filter((r) => /SEND/.test(r.tool_slug));
  const press = (part, name) =>
    part.getByRole("button", { name, exact: true }).click();
  const tells = (turn, words) =>
    until(
      async () =>
        (await turn.turn.locator(".acknowledged").count()) === 1 &&
        (await turn.told()) === words,
      `the chat doesn’t say “${words}”`,
    );
  const silent = async (turn) =>
    assert.equal(await turn.turn.locator(".acknowledged").count(), 0);
  // How often it was saved.
  const saved = async (turn) =>
    (
      await query(
        path,
        "SELECT value FROM events WHERE run=$1 AND kind='step' AND value LIKE '%\"outcome\"%'",
        [turn.id],
      )
    ).length;
  const gone = "Sent the cheese essay to yourself.";

  // Nothing is said while it waits or is on its way.
  let arrives = Promise.withResolvers();
  provider.run = () => arrives.promise;
  let turn = await ask(
    [mail(), { text: "It is about how old cheese is." }],
    "Write an essay about cheese and email it to me",
  );
  let body = await turn.done();
  assert.ok(offered(body).includes("SHOW_EMAIL_DRAFT"));
  // The bot’s name for it is Posse’s business and part of no email.
  const { args } = (await query(path, "SELECT args FROM drafts"))[0];
  assert.deepEqual(Object.keys(args).toSorted(), ["body", "subject", "to"]);
  await turn.change.waitFor();
  await silent(turn);
  let calls = plan.asked.length;
  await press(turn.change, "Send");
  await until(() => sent().length === 1, "the email didn’t go out");
  await turn.change.getByRole("button", { name: "Sending…" }).waitFor();
  await page.waitForTimeout(300);
  await silent(turn);
  assert.equal(await saved(turn), 0);
  arrives.resolve({ id: "sent" });
  await tells(turn, gone);
  // It is the last thing there, below what the bot had said.
  const last = await turn.turn.locator(".reply").last().innerText();
  assert.equal(last, gone);
  assert.deepEqual(await turn.reads(), [
    "Email Sent · sam@work.test · Why cheese matters",
    "It is about how old cheese is.",
  ]);
  assert.equal(await turn.line.count(), 0);
  assert.ok(!("called" in sent()[0].arguments));
  assert.equal(plan.asked.length, calls, "a model was asked for it");
  await shot("sent");
  console.log("The chat said what went out, and asked no model for it");

  // Sent from two windows at once, it is still one email and one message.
  arrives = Promise.withResolvers();
  turn = await ask([mail()], "Once more to me");
  await turn.done();
  await turn.change.waitFor();
  const [open] = await query(
    path,
    `SELECT d.id,max(e.seq) AS revision FROM drafts d JOIN events e ON e.run=d.run
     WHERE d.state='open' AND e.kind='step' GROUP BY d.id`,
  );
  const decide = () =>
    request("/integrations?conversation=scout", {
      action: "apps",
      op: "decide",
      id: open.id,
      revision: open.revision,
      allow: true,
    });
  const both = await Promise.all([decide(), decide()]);
  assert.deepEqual(both.map((r) => r.status).toSorted(), [200, 409]);
  await until(() => sent().length === 2, "the email didn’t go out");
  assert.equal((await decide()).status, 409);
  arrives.resolve({ id: "sent" });
  await tells(turn, gone);
  assert.equal((await decide()).status, 409);
  assert.deepEqual([sent().length, await saved(turn)], [2, 1]);
  provider.run = () => ({ id: "sent" });
  console.log("Two windows and a late answer said it once");

  // The bot hears that the chat said so, and says nothing twice.
  body = await (await ask([], "Thanks")).done();
  assert.match(
    JSON.stringify(body.input),
    /went out since and the chat already/,
  );

  // They changed what it is about, and someone else gets it.
  turn = await ask(
    [mail({ to: "ana@example.test", called_who: "Ana" })],
    "Send Ana the cheese essay",
  );
  await turn.done();
  await turn.change.getByLabel("Subject", { exact: true }).fill("On wine");
  const words = turn.change.getByRole("textbox", { name: "Message" });
  await words.fill("Wine is old.");
  await press(turn.change, "Send");
  await tells(turn, "Sent “On wine” to Ana.");
  assert.equal(sent().at(-1).arguments.subject, "On wine");
  turn = await ask(
    [mail({ to: "ana@example.test", called_who: "Ana" })],
    "And the cheese one to Ana",
  );
  await turn.done();
  await turn.change.getByLabel("To", { exact: true }).fill("leo@example.test");
  await press(turn.change, "Send");
  await tells(turn, "Sent the cheese essay.");
  assert.equal(sent().at(-1).arguments.recipient_email, "leo@example.test");
  console.log("What the person changed is what the chat went by");

  // Discarding says nothing, and neither does Undo. Sending it then does.
  turn = await ask([mail()], "One more to me");
  await turn.done();
  await press(turn.change, "Discard");
  await turn.change.getByText("Discarded").waitFor();
  await silent(turn);
  await page.waitForTimeout(650);
  await turn.change.getByRole("button", { name: "Undo discard" }).click();
  await turn.change.getByRole("button", { name: "Send" }).waitFor();
  await silent(turn);
  await page.waitForTimeout(650);
  await press(turn.change, "Send");
  await tells(turn, gone);
  assert.equal(await saved(turn), 1);

  // It couldn’t go out. Its card says why, and a second try can work.
  turn = await ask([mail()], "Another one to me");
  await turn.done();
  await turn.change.waitFor();
  const before = sent().length;
  provider.accounts.get(remote).status = "EXPIRED";
  await press(turn.change, "Send");
  await turn.change.getByRole("alert").getByText("nothing was sent").waitFor();
  await silent(turn);
  assert.deepEqual([sent().length, await saved(turn)], [before, 0]);
  await turn.change.getByRole("button", { name: "Sign in to Gmail" }).click();
  await until(() => newest()[0] !== remote, "no new sign-in");
  Object.assign(newest()[1], { owner: "sam@work.test", status: "ACTIVE" });
  const again = turn.change.getByRole("button", { name: "Send", exact: true });
  await again.waitFor();
  await again.click();
  await tells(turn, gone);
  assert.equal(sent().length, before + 1);

  // Nobody knows whether it went out, so nobody says that it did.
  provider.run = () => undefined;
  turn = await ask([mail()], "And one more to me");
  await turn.done();
  await press(turn.change, "Send");
  await turn.change.getByText("May have been sent").waitFor();
  assert.equal(await turn.said(), "Check Gmail before you try again.");
  await silent(turn);
  assert.equal(await saved(turn), 0);
  await shot("not-confirmed");
  provider.run = () => ({ id: "sent" });
  console.log("Discarded, failed and unconfirmed emails were not announced");

  // Two in one reply are one message, and it waits for each of them.
  turn = await ask(
    [
      [
        mail({
          to: "ana@example.test",
          called: "the invite",
          called_who: "Ana",
        }),
        mail({
          to: "leo@example.test",
          subject: "Agenda",
          called: "the agenda",
          called_who: "Leo",
        }),
      ],
    ],
    "Send Ana the invite and Leo the agenda",
  );
  await turn.done();
  await turn.change.nth(1).waitFor();
  const [first, second] = [turn.change.nth(0), turn.change.nth(1)];
  // What was typed belongs to its own card, in any order.
  await press(second, "Send");
  await tells(turn, "Sent the agenda to Leo.");
  await press(first, "Send");
  await tells(turn, "Sent the invite to Ana and the agenda to Leo.");
  await shot("two");

  // Another chat goes on at the same time, and hears nothing about it.
  arrives = Promise.withResolvers();
  provider.run = () => arrives.promise;
  const older = await ask([mail()], "A last one to me");
  await older.done();
  await press(older.change, "Send");
  const busy = await ask([{ text: "Soup it is." }], "What’s for dinner?");
  await busy.done();
  await page.locator(".chief").click();
  arrives.resolve({ id: "sent" });
  await until(() => saved(older), "it wasn’t saved while the chat was closed");
  await silent({ turn: page });
  const other = await query(
    path,
    "SELECT FROM events e JOIN runs r ON r.id=e.run WHERE r.conversation<>'scout' AND e.value LIKE '%\"outcome\"%'",
  );
  assert.equal(other.length, 0);
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await tells(older, gone);
  await silent(busy);
  console.log("Chats and emails didn’t get into each other’s way");

  // A paired phone reads the same words.
  provider.run = () => ({ id: "sent" });
  const { code } = await (
    await request("/routines?conversation=scout", { op: "invite" })
  ).json();
  const phone = async (route, pass) =>
    (
      await fetch(origin + route, {
        method: "POST",
        headers: { authorization: "Bearer " + pass },
        body: "{}",
      })
    ).json();
  const { token } = await phone("/pair", code);
  const { turns } = await phone("/companion?conversation=scout", token);
  const feed = turns.find((t) => t.id === older.id);
  assert.equal(feed.reply, "All done.\n\n" + gone);
  assert.ok(!("steps" in feed));

  // One is on its way when Posse closes. What was said stays, once, and the one
  // that was cut off isn’t announced.
  provider.run = () => new Promise(() => {});
  const cut = await ask([mail()], "The very last one to me");
  await cut.done();
  const many = sent().length;
  await press(cut.change, "Send");
  await until(() => sent().length === many + 1, "the email didn’t go out");
  calls = plan.asked.length;
  await stop();
  await start();
  await page.reload();
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await cut.change.getByText("May have been sent").waitFor();
  await silent(cut);
  await tells(older, gone);
  assert.equal(await saved(older), 1);
  assert.equal(sent().length, many + 1, "a restart sent it again");
  assert.equal(plan.asked.length, calls, "a restart asked a model");
  console.log("A restart said nothing twice and sent nothing again");
}
export { emailOutcomes as "email-outcomes" };
