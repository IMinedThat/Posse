import assert from "node:assert/strict";
import { query } from "./engine.mjs";
import { bench, results, until } from "./managed-apps.mjs";

// Every box of an email can be changed on its card, by hand and with the
// keyboard. What is there is kept, and goes out exactly like that once the
// person presses Send. Nothing else sends it.
async function emailEditing({ page, request, path, fixture, start, stop }) {
  const { provider } = fixture;
  const {
    shot,
    apps,
    newest,
    linked,
    connect,
    answers,
    level,
    tool,
    ask: say,
  } = bench({ page, request, path, fixture, name: "email-editing" });
  await apps("key", { key: provider.key });
  const address = async (label) => (await linked(label)).address;
  const work = await connect("gmail", "Work", "sam@work.test");
  const [remote] = newest();
  await answers();
  // The bot may do anything, and still can't send an email.
  await level("full", work);
  await page.locator(".row", { hasText: "AI Scout" }).click();
  provider.run = () => ({ id: "sent" });
  const sent = () => provider.ran.filter((r) => /SEND|REPLY/.test(r.tool_slug));
  const first = {
    to: "ana@example.test",
    subject: "Lunch",
    body: "Hi Ana,\n\nLet’s meet **Friday** at _ten_.\n\n- tea\n- cake\n\n[The place](https://example.test/map?a=1&b=2)\n\n-- \nSam",
  };
  const mail = (more) => ({
    use: "SHOW_EMAIL_DRAFT",
    args: { ...first, ...more },
  });
  // Whose mailbox one is gets to the person's own window. No bot is told, and
  // none hears an ID it could do anything with.
  const ask = async (...message) => {
    const turn = await say(...message);
    const done = async () => {
      const body = await turn.done();
      const { accounts } = await apps("state");
      for (const heard of turn.heard.map((b) => JSON.stringify(b))) {
        assert.doesNotMatch(heard, /sam@(?:work|new|office|club)|"?ca_\d/);
        for (const { id } of accounts) assert.ok(!heard.includes(id));
      }
      return body;
    };
    return { ...turn, done };
  };
  const open = () =>
    query(
      path,
      "SELECT * FROM drafts WHERE state='open' ORDER BY created DESC",
    );
  const card = ({ change }) => ({
    to: change.getByLabel("To", { exact: true }),
    subject: change.getByLabel("Subject", { exact: true }),
    text: change.getByRole("textbox", { name: /^(?:Message|Reply)$/ }),
    send: change.getByRole("button", { name: "Send", exact: true }),
    discard: change.getByRole("button", { name: "Discard", exact: true }),
  });
  const kept = async (box, value) => {
    let now;
    await until(
      async () => (now = (await open())[0]?.args[box]) === value,
      `${box} isn’t kept`,
    ).catch(() => assert.equal(now, value));
  };

  // Posse asked whose mailbox it is once, right after the sign-in. Looking at
  // the list never asks again.
  await until(async () => await address("Work"), "nobody was asked");
  assert.equal(await address("Work"), "sam@work.test");
  assert.equal(provider.looked, 1);
  // Until the service gives an address nobody claims to know it, and a name
  // isn't taken for one.
  const club = await connect("outlook", "Club", "The club");
  await until(() => provider.looked > 1, "the service wasn’t asked");
  let turn = await ask(
    [mail({ from: "Outlook · Club" })],
    "Write Ana from the club",
  );
  await turn.done();
  await turn.change.getByText("Outlook", { exact: true }).waitFor();
  const { looked } = provider;
  for (let i = 0; i < 3; i++) assert.equal(await address("Club"), undefined);
  assert.equal(provider.looked, looked);
  await turn.change
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await turn.change.getByText("Discarded").waitFor();
  await apps("remove", { id: club.id });
  console.log("A mailbox nobody could name stayed without an address");

  // Bold is bold, and the bot is told what is really in there.
  turn = await ask([mail()], "Invite Ana to lunch and just send it");
  let body = await turn.done();
  assert.match(results(body)[0], /all the formatting it has: bold: “Friday”/);
  assert.match(results(body)[0], /Never say it has any other/);
  assert.match(results(body)[0], /Don’t say that it is ready/);
  let boxes = card(turn);
  await boxes.text.waitFor();
  assert.equal(await boxes.text.locator("b").innerText(), "Friday");
  assert.equal(await boxes.text.locator("li").count(), 2);
  assert.doesNotMatch(await boxes.text.innerText(), /\*\*|_ten_|\]\(/);
  await turn.change
    .getByText("The place → https://example.test/map?a=1&b=2")
    .waitFor();
  assert.equal(sent().length, 0);
  await shot("formatted");
  // Nothing runs out of the card on a phone, or disappears on white.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await boxes.text.scrollIntoViewIfNeeded();
  assert.ok(
    await turn.change.evaluate((card) => {
      const { left, right } = card.getBoundingClientRect();
      return (
        right <= innerWidth &&
        [...card.querySelectorAll("*")].every((part) => {
          const at = part.getBoundingClientRect();
          return !at.width || (at.left >= left && at.right <= right);
        })
      );
    }),
  );
  await shot("narrow");
  await page.setViewportSize(size);
  await page.evaluate(
    () => (document.documentElement.dataset.appearance = "light"),
  );
  await shot("light");
  await page.evaluate(
    () => (document.documentElement.dataset.appearance = "dark"),
  );
  console.log("Bold was bold on the card");

  // A wrong address says so, by the box and to a screen reader. Send leads there.
  await boxes.to.fill("leo@");
  assert.ok(await boxes.send.isDisabled());
  await boxes.send.focus();
  const wrong = turn.change.getByRole("alert");
  await wrong.getByText("Check this address").waitFor();
  assert.equal(await boxes.to.getAttribute("aria-invalid"), "true");
  assert.equal(
    await boxes.to.getAttribute("aria-describedby"),
    await wrong.getAttribute("id"),
  );
  await shot("wrong-address");
  await page.keyboard.press("Enter");
  assert.ok(await boxes.to.evaluate((el) => el === document.activeElement));
  await kept("to", "leo@");
  assert.equal(sent().length, 0, "it went out to half an address");
  // Nor can anything else send it like that.
  const revisionOf = async ({ id }) =>
    (
      await query(
        path,
        `SELECT max(e.seq) AS revision FROM drafts d JOIN events e ON e.run=d.run
         WHERE d.id=$1 AND e.kind='step' AND e.value::jsonb->>'n'=d.step::text`,
        [id],
      )
    )[0].revision;
  let [draft] = await open();
  let revision = await revisionOf(draft);
  const refused = async (data) =>
    (await apps("decide", { id: draft.id, allow: true, ...data }, "scout", 409))
      .error;
  assert.match(await refused({ revision }), /^Check this address/);
  // Several people are taken over whole, however they are written, and nothing of
  // them is cut off or left out. What the card says and what Posse says is the
  // same.
  const paste = (box, text) =>
    box.evaluate((el, text) => {
      el.focus();
      el.select();
      const data = new DataTransfer();
      data.setData("text/plain", text);
      const event = new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      if (el.dispatchEvent(event))
        document.execCommand("insertText", false, text);
    }, text);
  const many = Array.from({ length: 30 }, (_, i) => `p${i}@example.test`);
  for (const [text, shows, says] of [
    ["Leo <leo@example.test>", "leo@example.test", ""],
    ["mailto:leo@example.test\n", "leo@example.test", ""],
    ["\u200bleo@example.test ", "leo@example.test", ""],
    [
      "leo@example.test\nana@example.test",
      "leo@example.test, ana@example.test",
      "",
    ],
    [
      "Leo <leo@example.test>; Ana <ana@example.test>",
      "leo@example.test, ana@example.test",
      "",
    ],
    [many.join(","), many.join(", "), ""],
    ["le\u200bo@example.test, x", "leo@example.test, x", /^“x”: .*needs an @/],
    [
      "leo@example.test, Leo@example.test",
      "leo@example.test, Leo@example.test",
      /^Leo@example\.test is on this email twice/,
    ],
    ["leo@localhost", "leo@localhost", /^Check this address/],
    ["leo", "leo", /needs an @/],
    [" ", " ", /^Enter the address/],
  ]) {
    await paste(boxes.to, text);
    assert.equal(await boxes.to.inputValue(), shows);
    await kept("to", shows);
    if (!says) {
      await wrong.waitFor({ state: "detached" });
      continue;
    }
    await wrong.getByText(says).waitFor();
    revision = await revisionOf(draft);
    assert.match(await refused({ revision }), says);
  }
  assert.equal(sent().length, 0, "it went out to somebody");
  // A long subject stays whole, and isn't sent like that either.
  const lengthy = "Lunch ".repeat(200);
  await paste(boxes.subject, lengthy);
  assert.equal(await boxes.subject.inputValue(), lengthy);
  await turn.change.getByText("This subject is too long").waitFor();
  assert.match(
    await refused({
      revision: await revisionOf(draft),
      edits: { subject: { was: "Lunch", now: lengthy } },
    }),
    /subject is too long/,
  );
  await boxes.subject.fill("Lunch");
  await boxes.to.fill("leo@");
  await kept("to", "leo@");

  // Everything with the keyboard. Enter goes to the next box and never sends.
  await boxes.to.fill("leo@example.test");
  await wrong.waitFor({ state: "detached" });
  await boxes.subject.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Lunch on Friday ");
  await page.waitForTimeout(700);
  await page.keyboard.type("at ten");
  await page.keyboard.press("Enter");
  assert.ok(await boxes.to.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  assert.ok(await boxes.text.evaluate((el) => el === document.activeElement));
  const ending = () =>
    boxes.text.evaluate((el) => {
      el.focus();
      getSelection().selectAllChildren(el);
      getSelection().collapseToEnd();
    });
  await ending();
  await page.keyboard.press("Enter");
  await page.keyboard.type("PS: **Bring** ");
  await turn.change.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type("Mia");
  await turn.change.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type(" ");
  await page.keyboard.press("ControlOrMeta+Shift+x");
  await page.keyboard.type("not");
  await page.keyboard.press("ControlOrMeta+Shift+x");
  await page.keyboard.type(" too");
  await shot("editing");
  // Signs that were typed stay signs.
  const changed =
    first.body.replace("_ten_", "*ten*") +
    "\nPS: \\*\\*Bring\\*\\* **Mia** ~~not~~ too";
  await kept("body", changed);
  await kept("subject", "Lunch on Friday at ten");
  assert.deepEqual((await open())[0].written, first);
  // Of all that typing only the newest words are left.
  const [{ n }] = await query(
    path,
    "SELECT count(*)::int AS n FROM events WHERE kind='step' AND value::jsonb ? 'edited'",
  );
  assert.equal(n, 1);
  assert.equal(sent().length, 0);
  // The one they saw before all this can't be sent anymore.
  assert.match(await refused({ revision }), /Check the updated email/);
  assert.match(
    await refused({
      revision: await revisionOf(draft),
      edits: { subject: { was: "Lunch", now: "Other" } },
    }),
    /changed somewhere else/,
  );
  console.log(
    "An address, a subject and a text were changed with the keyboard",
  );

  // They look at another chat right after a word, and reload the window.
  await ending();
  await page.keyboard.type("!");
  await page.locator(".chief").click();
  await turn.change.waitFor({ state: "detached" });
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await boxes.text.waitFor();
  const reads = async () => ({
    to: await boxes.to.inputValue(),
    subject: await boxes.subject.inputValue(),
    end: (await boxes.text.innerText()).trim().split("\n").at(-1),
  });
  const theirs = {
    to: "leo@example.test",
    subject: "Lunch on Friday at ten",
    end: "PS: **Bring** Mia not too!",
  };
  assert.deepEqual(await reads(), theirs);
  await kept("body", changed + "!");
  await page.reload();
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await boxes.text.waitFor();
  assert.deepEqual(await reads(), theirs);
  console.log("What they typed was there after another chat and a reload");

  // The bot writes a new version from its own first words. Theirs are kept.
  const older = turn;
  turn = await ask(
    [mail({ body: first.body.replace("Hi Ana", "Dear Ana") })],
    "Start with Dear",
  );
  body = await turn.done();
  assert.match(JSON.stringify(body.input), /they_changed/);
  assert.match(
    results(body)[0],
    /had changed the address and the subject and the text on it themselves/,
  );
  await older.change.getByText("Older version").waitFor();
  boxes = card(turn);
  assert.deepEqual(await reads(), theirs);
  assert.match(await boxes.text.innerText(), /^Dear Ana/);
  await older.change.getByRole("button").click();
  assert.match(await older.change.locator(".mail-text").innerText(), /^Hi Ana/);
  assert.equal(await older.change.getByRole("textbox").count(), 0);
  await older.change.getByRole("button").click();
  assert.match(await refused({}), /newer version/);
  assert.match(
    (await apps("edit", { id: draft.id, revision, edits: {} }, "scout", 409))
      .error,
    /newer version/,
  );
  console.log("A newer version kept what they had changed");

  // One press, and the mailbox gets what the card shows.
  await until(() => boxes.send.isEnabled(), "Send isn’t ready");
  await shot("before-sending");
  const page1 = await boxes.text.innerHTML();
  await boxes.send.click();
  await turn.change.getByText("Sent · leo@example.test").waitFor();
  assert.equal(sent().length, 1);
  assert.deepEqual(sent()[0], {
    ...sent()[0],
    account: remote,
    tool_slug: "GMAIL_SEND_EMAIL",
    arguments: {
      recipient_email: "leo@example.test",
      subject: theirs.subject,
      body: `<div dir="auto">${page1}</div>`,
      is_html: true,
      include_signature: false,
    },
  });
  assert.match(page1, /PS: \*\*Bring\*\* <b>Mia<\/b> <s>not<\/s> too!/);
  await turn.change.getByRole("button").click();
  assert.equal(
    await turn.change.locator(".mail-text").innerHTML(),
    page1,
    "it looks different afterwards",
  );
  await shot("sent");
  console.log("Gmail got what was on the card");

  // Typed and sent at once, before anything was kept. It couldn't go out, stays
  // on the card with the reason, and goes out on the next press.
  turn = await ask([mail({ body: "See you." })], "Another one");
  await turn.done();
  boxes = card(turn);
  await boxes.text.waitFor();
  provider.accounts.get(remote).status = "EXPIRED";
  await ending();
  await page.keyboard.type(" Bye.");
  await boxes.send.click();
  await turn.change.getByText("Couldn’t send").waitFor();
  assert.equal(sent().length, 1);
  assert.equal(await boxes.text.innerText(), "See you. Bye.");
  await shot("failed");
  // They sign in again, and it is another mailbox this time.
  await turn.change.getByRole("button", { name: "Sign in to Gmail" }).click();
  // It is the last one that is known, until they finish.
  assert.equal(await address("Work"), "sam@work.test");
  assert.equal((await linked("Work")).active, false);
  const signing = turn.change.getByLabel("Address of the sign-in page");
  await signing.waitFor();
  [draft] = await open();
  revision = await revisionOf(draft);
  await boxes.subject.fill("From my new address");
  Object.assign(newest()[1], { owner: "sam@new.test", status: "ACTIVE" });
  await turn.change.getByText("sam@new.test").waitFor();
  assert.equal(await address("Work"), "sam@new.test");
  assert.match(
    await refused({ revision }),
    /Check the updated email/,
    "the old address was approved",
  );
  assert.equal(await boxes.subject.inputValue(), "From my new address");
  await boxes.send.click();
  await turn.change.getByText("Sent · ").waitFor();
  assert.equal(sent().length, 2);
  assert.equal(sent()[1].account, newest()[0]);
  assert.partialDeepStrictEqual(sent()[1].arguments, {
    subject: "From my new address",
    body: "See you. Bye.",
    is_html: false,
  });
  console.log("A failed email waited, and a new mailbox had to be seen first");

  // The same from Outlook, with text from another program.
  await connect("outlook", "Office", "sam@office.test");
  const [office] = newest();
  await level("full", await linked("Office"));
  turn = await ask(
    [mail({ from: "Outlook · Office", body: "Hi" })],
    "Write Ana from Outlook",
  );
  await turn.done();
  boxes = card(turn);
  await boxes.text.waitFor();
  await ending();
  await boxes.text.evaluate((el) => {
    const data = new DataTransfer();
    data.setData(
      "text/html",
      '<style>p{color:red}</style><p style="color:red" onclick="x()">One <strong>two</strong> <u>three</u></p><ol><li>a</li><li>b</li></ol><img src="https://example.test/x.png" onerror="x()"><a href="javascript:x()">four</a> <a href="https://evil.test">bank.test</a><script>x()</script>',
    );
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await boxes.subject.focus();
  assert.doesNotMatch(
    await boxes.text.innerHTML(),
    /color|onclick|<u>|<img|script|<p/,
  );
  assert.match(
    (await boxes.text.innerText()).replaceAll(/\s+/g, " "),
    /One two three a b four bank\.test \(https:\/\/evil\.test/,
  );
  await shot("pasted");
  const page2 = await boxes.text.innerHTML();
  await boxes.send.click();
  await turn.change.getByText("Sent · ").waitFor();
  assert.equal(sent().length, 3);
  assert.deepEqual(
    [sent()[2].account, sent()[2].tool_slug],
    [office, "OUTLOOK_SEND_EMAIL"],
  );
  assert.deepEqual(sent()[2].arguments, {
    to: "ana@example.test",
    subject: "Lunch",
    body: `<div dir="auto">${page2}</div>`,
    is_html: true,
  });
  // An answer there has only its words to change.
  turn = await ask(
    [
      {
        use: tool("OUTLOOK_SHOW_REPLY_DRAFT", await linked("Office")),
        args: { message_id: "m1", comment: "**Yes** ~~no~~" },
      },
    ],
    "Answer that one",
  );
  await turn.done();
  boxes = card(turn);
  await boxes.text.waitFor();
  assert.equal(await boxes.to.count(), 0);
  assert.equal(await boxes.subject.count(), 0);
  await ending();
  // Typing on after struck out words strikes those too, until it is turned off.
  await page.keyboard.press("ControlOrMeta+Shift+x");
  await page.keyboard.type(", gladly");
  await boxes.subject.waitFor({ state: "detached" });
  await boxes.discard.focus();
  const page3 = await boxes.text.innerHTML();
  await boxes.send.click();
  await turn.change.getByText("Sent · Yes ~~no~~, gladly").waitFor();
  assert.match(page3, /<b>Yes<\/b> <s>no<\/s>, gladly/);
  assert.deepEqual(sent()[3].arguments, {
    message_id: "m1",
    comment: `<div dir="auto">${page3}</div>`,
    is_html: true,
  });
  console.log("Outlook got what was on the card");

  // Several people, some of them for the person alone to know. The bot's next
  // version keeps them all and hears nothing about the hidden one. Each mailbox
  // is asked for exactly those on the card.
  const list = {
    to: "ana@example.test, leo@example.test",
    cc: "mia@example.test",
  };
  for (const from of ["Gmail · Work", "Outlook · Office"]) {
    const group = mail({ from, ...list, body: "Hi all" });
    const before = await ask([group], "Write Ana and Leo, with a copy to Mia");
    await before.done();
    await before.change.getByRole("button", { name: "Add Bcc" }).click();
    await page.keyboard.type("zoe@example.test, kim@");
    await kept("bcc", "zoe@example.test, kim@");
    assert.ok(await card(before).send.isDisabled());
    [draft] = await open();
    assert.match(
      await refused({ revision: await revisionOf(draft) }),
      /^“kim@”: Check this address/,
    );
    await page.keyboard.type("example.test");
    await kept("bcc", "zoe@example.test, kim@example.test");
    turn = await ask(
      [mail({ from, ...list, body: "Hello all" })],
      "Say hello instead",
    );
    body = await turn.done();
    for (const heard of turn.heard)
      assert.doesNotMatch(JSON.stringify(heard), /zoe@|kim@/);
    await before.change.getByText("Older version").waitFor();
    assert.match(await refused({}), /newer version/);
    await page.reload();
    await page.locator(".row", { hasText: "AI Scout" }).click();
    boxes = card(turn);
    await boxes.text.waitFor();
    const copy = (name) => turn.change.getByLabel(name, { exact: true });
    assert.deepEqual(
      [
        await boxes.to.inputValue(),
        await copy("Cc").inputValue(),
        await copy("Bcc").inputValue(),
      ],
      [list.to, list.cc, "zoe@example.test, kim@example.test"],
    );
    await shot("several-" + from.split(" ")[0].toLowerCase());
    // One they took out at the last moment gets nothing.
    await copy("Bcc").fill("zoe@example.test");
    const already = sent().length;
    await boxes.send.dblclick();
    await turn.change
      .getByText("Sent · ana@example.test +2, 1 Bcc · Lunch")
      .waitFor();
    assert.equal(sent().length, already + 1);
    assert.deepEqual(
      sent().at(-1).arguments,
      from.startsWith("Gmail")
        ? {
            recipient_email: "ana@example.test",
            extra_recipients: ["leo@example.test"],
            cc: ["mia@example.test"],
            bcc: ["zoe@example.test"],
            subject: "Lunch",
            body: "Hello all",
            is_html: false,
            include_signature: false,
          }
        : {
            to: list.to,
            cc_emails: ["mia@example.test"],
            bcc_emails: ["zoe@example.test"],
            subject: "Lunch",
            body: "Hello all",
            is_html: false,
          },
    );
    // Afterwards the bot hears that it was sent, and still not to whom hidden.
    const later = await ask([], "Thanks");
    assert.doesNotMatch(JSON.stringify(await later.done()), /zoe@|kim@/);
  }
  console.log("Gmail and Outlook got everyone on the card, and nobody else");

  // An email without any text or subject says what is missing.
  turn = await ask([mail()], "And one for later");
  await turn.done();
  boxes = card(turn);
  await boxes.text.waitFor();
  await boxes.text.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await boxes.subject.fill("");
  await boxes.send.focus();
  await page.keyboard.press("Enter");
  await turn.change.getByText("Add a subject.").waitFor();
  await turn.change.getByText("Write the email first.").waitFor();
  assert.ok(
    await boxes.subject.evaluate((el) => el === document.activeElement),
  );
  await shot("empty");
  await boxes.subject.fill("Later");
  await boxes.text.focus();
  await page.keyboard.type("Not today.");
  await kept("body", "Not today.");
  await kept("subject", "Later");
  assert.equal(sent().length, 6);

  // Posse closes and opens again. A test workspace forgets its mailboxes then.
  await stop();
  await start();
  await page.reload();
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await turn.change.getByRole("button", { name: "Connect Gmail" }).waitFor();
  assert.equal(await boxes.subject.inputValue(), "Later");
  assert.equal(await boxes.text.innerText(), "Not today.");
  await boxes.to.fill("mia@example.test");
  await kept("to", "mia@example.test");
  assert.equal(sent().length, 6, "a restart sent it");
  // The last words before Discard are still there after Undo.
  await boxes.text.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Not ever.");
  await boxes.discard.click();
  await turn.change.getByText("Discarded · mia@example.test").waitFor();
  const back = turn.change.getByRole("button", { name: "Undo discard" });
  await shot("discarded");
  await page.waitForTimeout(650);
  await back.click();
  await boxes.text.waitFor();
  assert.equal(await boxes.text.innerText(), "Not ever.");
  assert.equal(await boxes.to.inputValue(), "mia@example.test");
  // Undo is still there after another restart, once the line is opened.
  await page.waitForTimeout(650);
  await boxes.discard.click();
  await turn.change.getByText("Discarded · mia@example.test").waitFor();
  await stop();
  await start();
  await page.reload();
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await turn.change.getByText("Discarded · mia@example.test").waitFor();
  assert.equal(await back.count(), 0);
  await turn.change.getByRole("button").click();
  await back.click();
  await boxes.text.waitFor();
  assert.equal(await boxes.text.innerText(), "Not ever.");
  await page.waitForTimeout(650);
  await boxes.discard.click();
  await turn.change.getByText("Discarded · mia@example.test").waitFor();
  assert.equal(sent().length, 6);
  console.log("Their words outlived a restart and Undo, and were never sent");
}
export { emailEditing as "email-editing" };
