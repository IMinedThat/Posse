import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { query } from "./engine.mjs";
import { bench, offered, results, until } from "./managed-apps.mjs";

// What the bot was told right with the newest message.
const newestWords = (body) => {
  const { content } = body.input.findLast((x) => x.role === "user");
  return typeof content === "string" ? content : content.at(-1).text;
};

// The owner's rule: an email a bot writes comes up on a card with Discard and
// Send, however it was asked for and whatever the bot may do otherwise. It goes
// out when the person presses Send, and never before.
export async function emails({
  page,
  request,
  path,
  origin,
  fixture,
  start,
  stop,
}) {
  const { provider, plan } = fixture;
  const { shot, apps, newest, connect, answers, level, tool, ask, follow } =
    bench({ page, request, path, fixture, name: "emails" });
  await apps("key", { key: provider.key });
  const work = await connect("gmail", "Work", "sam@work.test");
  const [remote] = newest();
  await connect("gmail", "Personal", "sam@home.test");
  const [home] = newest();
  await answers();
  const mail = (more) => ({
    use: "SHOW_EMAIL_DRAFT",
    args: {
      to: "ana@example.test",
      subject: "Tuesday",
      body: "See you at ten.",
      ...more,
    },
  });
  const sent = () => provider.ran.filter((r) => /SEND|REPLY/.test(r.tool_slug));
  const waits =
    "Email Not sent yet Tuesday From sam@work.test To ana@example.test Cc Bcc See you at ten. Discard Send";
  const gone = "Email Sent · ana@example.test · Tuesday";
  const unsent = "Email Discarded · ana@example.test · Tuesday";
  const press = (part, name) =>
    part.getByRole("button", { name, exact: true }).click();
  const draft = async () =>
    (
      await query(path, "SELECT * FROM drafts ORDER BY created DESC LIMIT 1")
    )[0];
  const refused = async (id, allow, who) =>
    (await apps("decide", { id, allow }, who, 409)).error;
  const scout = page.locator(".row", { hasText: "AI Scout" });

  // The person is in another chat. The reply doesn't wait for them, and nobody
  // is hurried.
  provider.run = () => ({ id: "sent" });
  await level("ask", work);
  await page.locator(".chief").click();
  let turn = await ask(
    [[{ text: "Here it is." }, mail()], mail()],
    "Write Ana that ten is fine",
  );
  let body = await turn.done();
  assert.ok(offered(body).includes(mail().use));
  assert.ok(!offered(body).some((name) => /_SEND_|CREATE/.test(name)));
  assert.match(body.instructions, /Emails always work the same way here/);
  assert.match(
    newestWords(body),
    /^\[Posse: If they want an email.*\]\nWrite Ana that ten is fine/,
  );
  assert.match(results(body)[0], /has not been sent, and only they can send/);
  assert.match(results(body)[1], /already on its card/);
  assert.equal(await page.getByText("Needs your OK").count(), 0);
  await scout.click();
  await turn.change.waitFor();
  assert.deepEqual(await turn.reads(), ["Here it is.", waits, "All done."]);
  assert.equal(await turn.line.count(), 0);
  assert.equal(sent().length, 0);
  await shot("waits");
  console.log("An email came up on its card, and the reply didn't wait for it");

  // It goes out once, however often and from however many windows.
  const arrives = Promise.withResolvers();
  provider.run = () => arrives.promise;
  let { id } = await draft();
  let clicks = 0;
  const count = (r) => (clicks += !!r.postData()?.includes('"decide"'));
  page.on("request", count);
  await turn.change
    .getByRole("button", { name: "Send", exact: true })
    .dblclick();
  const going = turn.change.getByRole("button", { name: "Sending…" });
  await going.waitFor();
  assert.ok(await going.isDisabled());
  // Nothing else on the card can be pressed or changed meanwhile.
  assert.equal(
    await turn.change.locator(":not([inert] *) > button:visible").count(),
    1,
  );
  assert.match(await refused(id, true), /already on its way/);
  assert.match(await refused(id, false), /already on its way/);
  await until(() => sent().length === 1, "the email didn't go out");
  await shot("sending");
  arrives.resolve({ id: "sent" });
  await turn.change.getByText("Sent · ").waitFor();
  assert.deepEqual(await turn.reads(), ["Here it is.", gone, "All done."]);
  assert.match(await refused(id, true), /already sent/);
  assert.equal(clicks, 1, "a double click is one answer");
  page.off("request", count);
  assert.deepEqual(
    [sent().length, sent()[0].account, sent()[0].tool_slug],
    [1, remote, "GMAIL_SEND_EMAIL"],
  );
  assert.partialDeepStrictEqual(sent()[0].arguments, {
    recipient_email: "ana@example.test",
    subject: "Tuesday",
    body: "See you at ten.",
  });
  // The details also have the second try, which came to nothing.
  assert.equal(
    await turn.steps(),
    "Email sent Gmail · Work Email not sent Didn’t work",
  );
  await page.keyboard.press("Escape");
  provider.run = () => ({ id: "sent" });
  console.log("It was sent once, by the person");

  // Full access changes nothing about it, whatever the message says. Another
  // bot can't answer for this one.
  await level("full", work);
  turn = await ask([mail()], "Email Ana and just send it, don’t ask me");
  await turn.done();
  await turn.change.waitFor();
  assert.deepEqual(await turn.reads(), [waits, "All done."]);
  ({ id } = await draft());
  assert.match(await refused(id, true, "main"), /changed nothing/);
  assert.equal(sent().length, 1, "it went out by itself");
  await press(turn.change, "Discard");
  await turn.change.getByText("Discarded").waitFor();
  assert.deepEqual(await turn.reads(), [unsent + " Undo", "All done."]);
  assert.match(await refused(id, true), /already discarded/);
  assert.equal(
    await turn.steps(),
    "Email not sent Gmail · Work You discarded it",
  );
  await page.keyboard.press("Escape");
  console.log("Full access didn't send anything by itself");

  // They didn't mean to. The email waits again as it was, and nothing that was
  // pressed or seen before counts for it.
  const seenAs = async (id) =>
    (
      await query(
        path,
        `SELECT max(e.seq) AS revision FROM drafts d JOIN events e ON e.run=d.run
         WHERE d.id=$1 AND e.kind='step' AND e.value::jsonb->>'n'=d.step::text`,
        [id],
      )
    )[0].revision;
  const restore = async (id, revision, who, status = 409) =>
    apps("restore", { id, revision }, who, status);
  const discarded = await seenAs(id);
  assert.match((await restore(id, discarded, "main")).error, /isn’t here/);
  assert.match((await restore(id, discarded - 1)).error, /changed in the mean/);
  assert.match((await restore(id)).error, /changed in the meantime/);
  assert.equal((await draft()).state, "discarded");
  // From two windows at once, it is one answer.
  const answered = await Promise.all(
    [1, 2].map(() =>
      request("/integrations?conversation=scout", {
        action: "apps",
        op: "restore",
        id,
        revision: discarded,
      }),
    ),
  );
  assert.deepEqual(answered.map((r) => r.status).toSorted(), [200, 409]);
  await turn.change.getByRole("button", { name: "Send" }).waitFor();
  assert.deepEqual(await turn.reads(), [waits, "All done."]);
  assert.equal(sent().length, 1, "Undo sent it");
  for (const revision of [undefined, discarded - 1, discarded])
    assert.match(
      (await apps("decide", { id, revision, allow: true }, "scout", 409)).error,
      /Check the updated email/,
    );
  assert.match(
    (await restore(id, await seenAs(id))).error,
    /already back\. Nothing was sent/,
  );
  // The bot hears that it waits again, and its next version takes its place.
  const again = await ask([mail({ body: "Eleven!" })], "Make it eleven");
  await again.done();
  assert.match(JSON.stringify(again.heard[0].input), /waits for them to press/);
  await turn.change.getByText("Older version").waitFor();
  assert.match((await restore(id, await seenAs(id))).error, /newer version/);
  // A discarded one stays away once there is a newer one.
  const { id: eleven } = await draft();
  await press(again.change, "Discard");
  await again.change.getByText("Discarded").waitFor();
  const twelve = await ask([mail({ body: "Twelve!" })], "Write her again");
  await twelve.done();
  await twelve.change.getByRole("button", { name: "Send" }).waitFor();
  // Undo right after Discard would be the second click of a double click.
  await page.waitForTimeout(650);
  await again.change.getByRole("button", { name: "Undo discard" }).click();
  await again.change
    .getByRole("alert")
    .getByText("There is a newer version of this email")
    .waitFor();
  assert.match((await restore(eleven, await seenAs(eleven))).error, /newer/);
  assert.equal(await page.locator(".change-answer").count(), 1);
  await press(twelve.change, "Discard");
  await twelve.change.getByText("Discarded").waitFor();
  assert.equal(sent().length, 1);
  console.log(
    "Undo brought an email back, unsent and never next to a newer one",
  );

  // Nobody is left out without a word.
  const both = "ana@example.test, leo@example.test";
  const several = await ask(
    [
      mail({ to: both }),
      mail({ to: `Ana <ana@example.test>, Leo <leo@example.test>` }),
      mail({
        subject: "Copies",
        body: "To: ana@example.test\nCc: leo@example.test\nSubject: Copies\n\nHi",
      }),
    ],
    "Write Ana and Leo",
  );
  body = await several.done();
  assert.match(results(body)[1], /already on its card/);
  assert.deepEqual(await several.reads(), [
    waits.replace("ana@example.test", both),
    "Email Not sent yet Copies From sam@work.test To ana@example.test Bcc Cc leo@example.test Hi Discard Send",
    "All done.",
  ]);
  assert.deepEqual((await draft()).args, {
    to: "ana@example.test",
    cc: "leo@example.test",
    subject: "Copies",
    body: "Hi",
  });
  await press(several.change.nth(1), "Discard");
  await several.change.nth(1).getByText("Discarded").waitFor();
  await press(several.change.nth(0), "Discard");
  await several.turn.getByText("2 emails").waitFor();

  // “Make it shorter.” The new version takes the place of the old one, and only
  // one of them can be sent.
  const older = "Email Older version · ana@example.test · Tuesday";
  const first = await ask([mail()], "Draft it again");
  await first.done();
  const old = await draft();
  const second = await ask([mail({ body: "Ten!" })], "Make it shorter");
  body = await second.done();
  assert.match(results(body)[0], /The older card is closed/);
  await first.change.getByText("Older version").waitFor();
  assert.deepEqual(await first.reads(), [older, "All done."]);
  assert.match(await refused(old.id, true), /There is a newer version/);
  // The bot is told what waits, and can say which one it changes when more than
  // the words is different.
  const properties = body.tools
    .flatMap((t) => t.tools ?? [])
    .find((t) => t.name === mail().use).parameters.properties;
  assert.deepEqual(properties.replaces.enum, [old.id.slice(0, 8)]);
  const replaces = (await draft()).id.slice(0, 8);
  const third = await ask(
    [mail({ to: "leo@example.test", replaces })],
    "No, it’s for Leo",
  );
  await third.done();
  await second.change.getByText("Older version").waitFor();
  assert.equal(await page.locator(".change-answer").count(), 1);
  await shot("newer-version");
  await press(third.change, "Send");
  await third.change.getByText("Sent · leo@example.test").waitFor();
  assert.equal(sent().length, 2);
  assert.equal(sent()[1].arguments.recipient_email, "leo@example.test");
  assert.ok(!("replaces" in sent()[1].arguments));
  console.log("A new version took the place of the old one");

  // With the next message the bot hears what became of each of them.
  body = await (await ask([], "Did you send it?")).done();
  const told = newestWords(body);
  const list = JSON.parse(told.split("\n")[1]);
  assert.match(told, /^\[Posse: The emails you showed in this chat/);
  assert.deepEqual(
    list.map((d) => [d.to, d.now.split(/ on |,/)[0]]),
    [
      ["leo@example.test", "they sent it"],
      ["ana@example.test", "a newer version took its place"],
      ["ana@example.test", "a newer version took its place"],
      ["ana@example.test", "they discarded it"],
      [both, "they discarded it"],
      ["ana@example.test", "they discarded it"],
      ["ana@example.test", "they discarded it"],
      ["ana@example.test", "a newer version took its place"],
      ["ana@example.test", "they sent it"],
    ],
  );
  console.log("The bot knew what became of its emails");

  // The access was taken away while it waited. That is about what the bot may
  // do, and the person sends this one. They can also name another mailbox.
  turn = await ask([mail()], "One more to Ana");
  await turn.done();
  await turn.change.waitFor();
  await level("off", work);
  await press(turn.change, "Send");
  await turn.change.getByText("Sent · ").waitFor();
  assert.deepEqual(await turn.reads(), [gone, "All done."]);
  assert.deepEqual([sent().length, sent()[2].account], [3, remote]);
  turn = await ask(
    [mail({ from: "Gmail · Personal" })],
    "Write Ana from my personal mailbox",
  );
  await turn.done();
  await turn.change.getByText("sam@home.test").waitFor();
  await press(turn.change, "Send");
  await turn.change.getByText("Sent · ").waitFor();
  assert.deepEqual([sent().length, sent()[3].account], [4, home]);

  // An answer goes out from the mailbox the email came in, where the bot found
  // it. It only takes reading for that.
  await level("read", work);
  const answer = {
    use: tool("GMAIL_SHOW_REPLY_DRAFT", work),
    args: {
      thread_id: "18c2f",
      recipient_email: "ana@example.test",
      message_body: "Ten works.",
    },
  };
  turn = await ask([answer], "Answer Ana that ten works");
  await turn.done();
  await turn.change.waitFor();
  assert.deepEqual(await turn.reads(), [
    "Reply Not sent yet From sam@work.test To ana@example.test Cc Bcc Ten works. Discard Send",
    "All done.",
  ]);
  await shot("answer");
  await press(turn.change, "Send");
  await turn.change.getByText("Sent · ").waitFor();
  assert.deepEqual(await turn.reads(), [
    "Reply Sent · ana@example.test",
    "All done.",
  ]);
  assert.deepEqual(
    [sent().length, sent()[4].account, sent()[4].tool_slug],
    [5, remote, "GMAIL_REPLY_TO_THREAD"],
  );
  assert.equal(sent()[4].arguments.thread_id, "18c2f");
  await level("ask", work);
  console.log("The person sent emails from the mailbox they belong to");

  // Two in one reply wait side by side. The second one waits its turn instead
  // of being turned down.
  const slow = [Promise.withResolvers(), Promise.withResolvers()];
  let started = 0;
  provider.run = () => slow[started++].promise;
  turn = await ask(
    [mail(), mail({ to: "leo@example.test" })],
    "Write to Ana and to Leo",
  );
  await turn.done();
  await turn.change.nth(1).waitFor();
  await press(turn.change.nth(0), "Send");
  await press(turn.change.nth(1), "Send");
  await until(() => started === 1, "the first email didn't go out");
  await page.waitForTimeout(400);
  assert.equal(started, 1, "both went out at once");
  slow[0].resolve({ id: "sent" });
  await until(() => started === 2, "the second email didn't go out");
  slow[1].resolve({ id: "sent" });
  await turn.change.getByText("2 emails").waitFor();
  assert.deepEqual(await turn.reads(), [
    "2 emails Sent · ana@example.test, leo@example.test",
    "All done.",
  ]);
  assert.equal(sent().length, 7);
  provider.run = () => ({ id: "sent" });
  console.log("Two emails went out one after the other");

  // Stopping the reply doesn't take the card along. Ana is no bot, so Posse
  // doesn't look for one.
  turn = await ask(
    [mail(), () => new Promise(() => {})],
    "Ask Ana to send me the invoice",
  );
  await turn.change.getByRole("button", { name: "Send" }).waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await turn.line.getByText("Cancelled").waitFor();
  assert.deepEqual(await turn.reads(), [waits]);
  await press(turn.change, "Send");
  await turn.change.getByText("Sent · ").waitFor();
  assert.equal(await turn.said(), "Cancelled");
  assert.equal(sent().length, 8);

  // A card can be the whole answer.
  turn = await ask([mail(), []], "Just show me the email");
  await turn.done();
  await turn.change.waitFor();
  assert.deepEqual(await turn.reads(), [waits]);
  assert.equal(await turn.line.count(), 0);
  await press(turn.change, "Discard");
  await turn.change.getByText("Discarded").waitFor();
  body = await (await ask([], "Thanks")).done();
  assert.match(
    newestWords(body),
    /\[Posse: With your last reply you showed an email on a card\.\]\nThanks/,
  );

  // The model types one out after all. Posse asks it once more, with nothing but
  // that answer, and the card comes up below.
  const typed =
    "Here you go:\n\nSubject: Tuesday\n\nHi Ana,\n\nSee you at ten.\n\nWant me to send it?";
  const secondLook = (body) =>
    body.input.length === 1 &&
    newestWords(body).includes("There is an email typed out in that answer");
  const slip = (step) => (body) => (secondLook(body) ? step : { text: typed });
  turn = await ask(
    [slip(mail()), { text: "Nobody sees this." }],
    "Write to ana@example.test about Tuesday",
  );
  body = await turn.done();
  assert.ok(secondLook(turn.heard[1]));
  assert.ok(!newestWords(turn.heard[1]).includes("Make it shorter"));
  assert.deepEqual(offered(turn.heard[1]).toSorted(), [
    answer.use,
    "SHOW_EMAIL_DRAFT",
  ]);
  await turn.change.waitFor();
  const reads = await turn.reads();
  assert.match(reads[0], /^Here you go: Subject: Tuesday/);
  assert.deepEqual(reads.slice(1), [waits]);
  await press(turn.change, "Discard");
  await turn.change.getByText("Discarded").waitFor();
  // An address that is nowhere in the chat was made up, so they fill it in.
  turn = await ask(
    [slip(mail({ to: "ana@made-up.example" })), []],
    "Write her about Tuesday",
  );
  body = await turn.done();
  assert.match(results(body)[0], /asks them for the address/);
  assert.equal(await turn.change.getByLabel("To").inputValue(), "");
  await press(turn.change, "Discard");
  await turn.change.getByText("Discarded · Tuesday").waitFor();
  // Nobody has asked for one lately, so this one was only read out.
  for (const about of ["Good morning", "What’s new?", "Any news from Ana?"])
    await (await ask([], about)).done();
  turn = await ask([{ text: typed }], "What does it say?");
  await turn.done();
  assert.equal(turn.heard.length, 1);
  // The bot hears that the last one was only text.
  body = await (await ask([], "Make it pop up")).done();
  assert.match(
    newestWords(body),
    /The email in your last reply was only text.*\]\nMake it pop up/,
  );
  console.log("An email that was typed out got its card");

  // The mailbox's own Drafts folder is only for those who ask for it.
  const folder = tool("GMAIL_CREATE_EMAIL_DRAFT", work);
  body = await (await ask([], "No, like make the draft")).done();
  assert.ok(!offered(body).includes(folder));
  body = await (await ask([], "Save it in my Gmail drafts")).done();
  assert.ok(offered(body).includes(folder));
  console.log("A draft was a card, unless the Drafts folder was asked for");

  // Nobody is there when a schedule writes one, so it waits like any other. The
  // same card is announced on a paired phone.
  await level("full", work);
  plan.answer = (body) =>
    results(body).length ? [{ text: "It’s ready." }] : [mail()];
  await query(
    path,
    `INSERT INTO routines(conversation,id,name,prompt,zone,wall,daily,enabled,due) VALUES
      ('scout',gen_random_uuid(),'Weekly note','Email Ana the weekly note','UTC',(now() AT TIME ZONE 'UTC')::date+time '09:00',true,true,now()-interval '1 second')`,
  );
  const scheduled = await until(
    async () =>
      (
        await query(
          path,
          "SELECT r.id FROM runs r JOIN deliveries d ON d.run=r.id WHERE r.status='done' AND r.conversation='scout'",
        )
      )[0],
    "the schedule didn't run",
  );
  turn = follow(scheduled.id);
  await turn.change.waitFor();
  assert.deepEqual(await turn.reads(), [waits, "It’s ready."]);
  await page.waitForTimeout(300);
  assert.equal(sent().length, 8, "a schedule sent an email");
  await query(path, "DELETE FROM routines");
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
  const paired = await phone("/pair", code);
  const feed = async () =>
    (await phone("/companion?conversation=scout", paired.token)).turns.at(-1)
      .reply;
  assert.equal(
    await feed(),
    "It’s ready.\n\nAn email from this reply waits in Posse on your computer. You can send it there.",
  );
  await press(turn.change, "Discard");
  await turn.change.getByText("Discarded").waitFor();
  assert.equal(await feed(), "It’s ready.");
  console.log("An email from a schedule waited too");

  // The answer from the service is lost. Nobody can say whether it went out, so
  // it can't be sent once more by accident.
  provider.run = () => undefined;
  turn = await ask([mail()], "Write Ana one more time");
  await turn.done();
  await press(turn.change, "Send");
  const maybe = "Email May have been sent · ana@example.test · Tuesday";
  await turn.change.getByText("May have been sent").waitFor();
  await turn.line.waitFor();
  assert.deepEqual(await turn.reads(), [maybe, "All done."]);
  assert.equal(await turn.said(), "Check Gmail before you try again.");
  assert.match(
    await refused((await draft()).id, true),
    /may already have been/,
  );
  assert.equal(sent().length, 9);
  await shot("not-confirmed");
  provider.run = () => ({ id: "sent" });

  // The sign-in ended while it waited. Nothing is sent until there is a new one,
  // and the card has the button for it. It may be another mailbox then.
  turn = await ask([mail()], "And again");
  await turn.done();
  await turn.change.waitFor();
  provider.accounts.get(remote).status = "EXPIRED";
  await press(turn.change, "Send");
  const alert = turn.change.getByRole("alert");
  await alert.getByText("Gmail ended this sign-in, so nothing").waitFor();
  const lapsed = turn.change.getByRole("button", { name: "Sign in to Gmail" });
  await lapsed.waitFor();
  assert.equal(await turn.change.locator(".change-answer > button").count(), 2);
  assert.equal(sent().length, 9);
  await shot("signed-out");
  await lapsed.click();
  await turn.change.getByLabel("Address of the sign-in page").waitFor();
  const [renewed, account] = newest();
  Object.assign(account, { owner: "sam@new.test", status: "ACTIVE" });
  await turn.change.getByText("sam@new.test").waitFor();
  assert.deepEqual(await turn.reads(), [
    waits.replace("work", "new"),
    "All done.",
  ]);
  await press(turn.change, "Send");
  await turn.change.getByText("Sent · ").waitFor();
  assert.equal(sent().length, 10);
  assert.equal(sent()[9].account, renewed);
  console.log("A lost answer and an ended sign-in never sent anything twice");

  // One waits and one is on its way when Posse closes. A test workspace forgets
  // its connections then, so this comes last.
  const left = await ask([mail()], "One for later");
  await left.done();
  await left.change.waitFor();
  provider.run = () => new Promise(() => {});
  const cut = await ask([mail({ subject: "Now" })], "And one for now");
  await cut.done();
  await press(cut.change, "Send");
  await until(() => sent().length === 11, "the email didn't go out");
  const quit = Date.now();
  await stop();
  assert.ok(Date.now() - quit < 6000, "it held up quitting");
  await start();
  await page.reload();
  await scout.click();
  await cut.change.getByText("May have been sent").waitFor();
  assert.equal(await cut.said(), "Check Gmail before you try again.");
  // Its mailbox is gone, so it says what it needs now.
  await left.change.getByRole("button", { name: "Connect Gmail" }).waitFor();
  assert.deepEqual(await left.reads(), [
    "Email Not sent yet Tuesday To ana@example.test Cc Bcc See you at ten. Discard Use Outlook Connect Gmail",
    "All done.",
  ]);
  await shot("after-a-restart");
  // A window that still shows Send can't send it either.
  const [{ id: stays }] = await query(
    path,
    "SELECT id FROM drafts WHERE state='open'",
  );
  assert.match(await refused(stays, true), /Check the updated email/);
  await press(left.change, "Discard");
  await left.change.getByText("Discarded").waitFor();
  assert.equal(sent().length, 11);
  const kept = JSON.stringify(await query(path, "SELECT * FROM events"));
  assert.ok(!kept.includes(provider.key));
  assert.ok(!kept.includes(readFileSync(path + "owner", "utf8")));
  console.log("A card outlived a restart");
}

// A bot that nobody gave anything to, and no mailbox yet. The email comes up on
// the same card, which has all it takes to send it.
async function firstEmail({ page, request, path, fixture }) {
  const { provider } = fixture;
  const { shot, apps, newest, linked, answers, level, ask } = bench({
    page,
    request,
    path,
    fixture,
    name: "first-email",
  });
  const mail = (more) => ({
    use: "SHOW_EMAIL_DRAFT",
    args: { to: "me", subject: "Bread", body: "Start the dough.", ...more },
  });
  const press = (part, name) =>
    part.getByRole("button", { name, exact: true }).click();
  const { ran } = provider;
  const reads = (turn, card) =>
    until(
      async () => (await turn.reads())[0] === card,
      `the card isn’t “${card}”`,
    );
  await answers();
  await page.locator(".row", { hasText: "AI Scout" }).click();

  // Emails haven't come up yet, so the bot isn't reminded of them.
  let body = await (await ask([], "What goes with soup?")).done();
  assert.ok(offered(body).includes("SHOW_EMAIL_DRAFT"));
  assert.doesNotMatch(newestWords(body), /\[Posse:/);

  // The person writes to themselves, before anything is set up.
  const own = await ask(
    [mail(), { text: "It’s ready." }],
    "New email to myself with a short text about bread",
  );
  body = await own.done();
  assert.ok(offered(body).includes("SHOW_EMAIL_DRAFT"));
  assert.match(
    newestWords(body),
    /^\[Posse: If they want an email.*\]\nNew email to myself/,
  );
  assert.ok(!offered(body).some((name) => name.startsWith("GMAIL")));
  assert.match(body.instructions, /never tell them to set anything up/);
  assert.match(
    results(body)[0],
    /asks them for a mailbox to send it from, so don’t bring that up/,
  );
  await own.change.waitFor();
  const needs = "Discard Use Outlook Connect Gmail";
  assert.deepEqual(await own.reads(), [
    "Email Not sent yet Bread To You Cc Bcc Start the dough. " + needs,
    "It’s ready.",
  ]);
  await shot("needs-a-mailbox");
  // There is more to do without a Composio account, so the button leads to
  // Gmail in Marketplace.
  const dialog = page.getByRole("dialog");
  await press(own.change, "Connect Gmail");
  await dialog.getByRole("heading", { name: "Gmail" }).waitFor();
  await shot("marketplace");
  await dialog.getByText("Use a project key instead").click();
  await dialog.getByPlaceholder("ak_…").fill(provider.key);
  await press(dialog, "Check and save key");
  await dialog.getByText("Any bot can then show you an email").waitFor();
  await shot("marketplace-ready");
  await press(dialog, "Close");
  console.log("An email came up before there was a mailbox");

  // Another one waits too, and nobody knows its address. A made-up one counts
  // for nothing.
  const other = await ask(
    [mail({ to: "leo@example.com", subject: "Saturday" })],
    "Ask Leo by email about Saturday",
  );
  body = await other.done();
  assert.match(
    results(body)[0],
    /asks them for a mailbox to send it from and the address/,
  );
  await reads(
    other,
    "Email Not sent yet Saturday To Cc Bcc Start the dough. " + needs,
  );

  // Now it is one sign-in, right from the card. Starting over is no second
  // account.
  await press(own.change, "Connect Gmail");
  const link = own.change.getByLabel("Address of the sign-in page");
  await link.waitFor();
  assert.match(await link.inputValue(), /^https:\/\/connect\.composio\.dev\//);
  await shot("signing-in");
  const previous = newest()[0];
  await press(own.change, "Open again");
  await until(
    async () =>
      newest()[0] !== previous &&
      (await link.inputValue()).endsWith(newest()[0]),
    "the old address is still there",
  );
  assert.equal((await apps("state")).accounts.length, 1);
  assert.equal(ran.length, 0);
  newest()[1].status = "ACTIVE";
  // Both cards hear about it by themselves.
  await reads(
    own,
    "Email Not sent yet Bread From sam@gmail.test To sam@gmail.test Cc Bcc Start the dough. Discard Send",
  );
  await reads(
    other,
    "Email Not sent yet Saturday From sam@gmail.test To Cc Bcc Start the dough. Discard Send",
  );
  assert.equal(ran.length, 0, "connecting sent it");
  await shot("ready");
  await press(own.change, "Send");
  await reads(own, "Email Sent · sam@gmail.test · Bread");
  assert.equal(ran.length, 1);
  assert.partialDeepStrictEqual(ran[0].arguments, {
    recipient_email: "sam@gmail.test",
    subject: "Bread",
    body: "Start the dough.",
  });
  console.log("It was connected and sent from its card");

  // The person fills in the address. Until then it can't go out.
  const to = other.change.getByLabel("To", { exact: true });
  const send = other.change.getByRole("button", { name: "Send", exact: true });
  assert.ok(await send.isDisabled());
  const [{ id }] = await query(
    path,
    "SELECT id FROM drafts WHERE state='open'",
  );
  for (const [more, why] of [
    [{}, /^Enter the address it goes to\./],
    [{ to: "leo" }, /needs an @/],
    [{ to: "leo@example.test, c@" }, /^“c@”: Check this address/],
    [{ to: "leo@example.test, Leo@Example.test" }, /on this email twice/],
  ])
    assert.match(
      (await apps("decide", { id, allow: true, ...more }, "scout", 409)).error,
      why,
    );
  await to.fill("leo@");
  assert.ok(await send.isDisabled());
  // What was typed is still there after looking at another chat.
  await page.locator(".chief").click();
  await other.change.waitFor({ state: "detached" });
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await other.change.waitFor();
  assert.equal(await to.inputValue(), "leo@");
  assert.equal(ran.length, 1, "looking around sent it");
  await to.fill("leo@example.test");
  await to.press("Enter");
  await page.waitForTimeout(200);
  assert.equal(ran.length, 1, "it takes a press on Send");
  await shot("address");
  await send.click();
  await reads(other, "Email Sent · leo@example.test · Saturday");
  assert.equal(ran.length, 2);
  assert.equal(ran[1].arguments.recipient_email, "leo@example.test");
  // The bot knows by now, for the next version.
  body = await (await ask([], "Thanks")).done();
  assert.match(JSON.stringify(body.input), /leo@example\.test/);
  console.log("The person filled in an address the bot didn't know");

  // Sending is all the bot got out of this. It still can't look into the
  // mailbox, and says where they can change that.
  assert.ok(!offered(body).some((name) => name.startsWith("GMAIL")));
  assert.match(body.instructions, /You can’t read their mail\./);
  assert.equal((await apps("state")).grants.length, 0);
  await level("read", await linked("Personal"));
  body = await (await ask([], "Thank you")).done();
  assert.ok(offered(body).some((name) => name.startsWith("GMAIL")));
  assert.doesNotMatch(body.instructions, /You can’t read their mail\./);

  // The mailbox is removed while an email waits. It can go out from any other,
  // also from Outlook. That one won't say whose it is at first.
  const last = await ask([mail()], "One more email to myself, please");
  await last.done();
  await last.change.getByRole("button", { name: "Send" }).waitFor();
  const [old] = await query(
    path,
    `SELECT d.id, max(e.seq) AS revision FROM drafts d
    JOIN events e ON e.run=d.run WHERE d.state='open' AND e.kind='step'
    AND e.value::jsonb->>'n'=d.step::text GROUP BY d.id`,
  );
  await apps("remove", { id: (await linked("Personal")).id });
  await reads(
    last,
    "Email Not sent yet Bread To You Cc Bcc Start the dough. " + needs,
  );
  await press(last.change, "Use Outlook");
  await last.change.getByLabel("Address of the sign-in page").waitFor();
  const [, account] = newest();
  Object.assign(account, { owner: undefined, status: "ACTIVE" });
  const waits = "From Outlook To You Cc Bcc Start the dough. Discard Send";
  await reads(last, "Email Not sent yet Bread " + waits);
  assert.match(
    (await apps("decide", { ...old, allow: true }, "scout", 409)).error,
    /Check the updated email/,
  );
  assert.equal(ran.length, 2);
  await press(last.change, "Send");
  const alert = last.change.getByRole("alert");
  await alert.getByText("Couldn’t find out your own address").waitFor();
  assert.equal(ran.length, 2);
  await shot("own-address-unknown");
  account.owner = "sam@outlook.test";
  await press(last.change, "Send");
  await reads(last, "Email Sent · sam@outlook.test · Bread");
  assert.equal(await alert.count(), 0);
  assert.deepEqual([ran.length, ran[2].tool_slug], [3, "OUTLOOK_SEND_EMAIL"]);
  assert.match(JSON.stringify(ran[2].arguments), /sam@outlook\.test/);
  console.log("The same email could go out from another mailbox");

  // The provider still says ACTIVE but now identifies a different user.
  const wrong = await ask(
    [mail({ subject: "Wrong account" })],
    "One last email to myself",
  );
  await wrong.done();
  await wrong.change
    .getByText("sam@outlook.test", { exact: false })
    .first()
    .waitFor();
  account.user = "another-fixture-user";
  await press(wrong.change, "Send");
  await wrong.change
    .getByRole("button", { name: "Sign in to Outlook" })
    .waitFor();
  assert.equal(ran.length, 3);
  await press(wrong.change, "Discard");
  await wrong.change.getByText("Discarded").waitFor();
  assert.equal(ran.length, 3);
  console.log("A mismatched account stopped the send");
}
export { firstEmail as "first-email" };
