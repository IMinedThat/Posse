import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { apps as catalog } from "../controller/app-catalog.ts";
import { query } from "./engine.mjs";
import { bench, offered, results, until } from "./managed-apps.mjs";

// What a person decides about a bot's emails, against the real controller and
// stand-ins for the services: a rule can keep an email from going out, and no
// rule, access or schedule ever sends one. `node lab/live.mjs --email-rules`.
export async function emailRules({
  page,
  request,
  path,
  fixture,
  start,
  stop,
}) {
  const { provider, plan } = fixture;
  const { shot, apps, connect, answers, level, tool, ask } = bench({
    page,
    request,
    path,
    fixture,
    name: "email-rules",
  });
  await apps("key", { key: provider.key });
  let work = await connect("gmail", "Work", "sam@work.test");
  let home = await connect("gmail", "Personal", "sam@home.test");
  await answers();
  await page.locator(".row", { hasText: "AI Scout" }).click();
  provider.run = () => ({ id: "sent" });
  const mail = (more) => ({
    use: "SHOW_EMAIL_DRAFT",
    args: { to: "ana@example.test", subject: "Tuesday", body: "Ten.", ...more },
  });
  const sent = () => provider.ran.filter((r) => /SEND|REPLY/.test(r.tool_slug));
  const drafts = () =>
    query(path, "SELECT * FROM drafts ORDER BY created DESC");
  const stored = async () => [
    ...(await query(path, "SELECT * FROM mail_rules ORDER BY address")),
  ];
  const revisionOf = async ({ id }) =>
    (
      await query(
        path,
        `SELECT max(e.seq) AS revision FROM drafts d JOIN events e ON e.run=d.run
         WHERE d.id=$1 AND e.kind='step' AND e.value::jsonb->>'n'=d.step::text`,
        [id],
      )
    )[0].revision;
  // What the window asks for, for a mailbox in Marketplace or a card.
  const rules = (at, who) => apps("mailRules", at, who);
  const set = (what, data, { at = { account: work.id }, who, status } = {}) =>
    apps(
      "mailRule",
      { ...at, mailbox: work.id, do: what, ...data },
      who,
      status,
    );
  const add = (kind, address, more) => set("add", { kind, address }, more);
  const drop = async (address) => {
    const { mailbox } = await rules({ account: work.id });
    const { id } = mailbox.rules.find((r) => r.address === address);
    return set("remove", { rule: id });
  };
  // Presses Send the way the card does, without its own checks.
  const send = async (draft, more = {}, status = 200) =>
    apps(
      "decide",
      {
        id: draft.id,
        allow: true,
        revision: await revisionOf(draft),
        ...more,
      },
      "scout",
      status,
    );
  const settled = (draft, state) =>
    until(async () => {
      const [now] = await query(path, "SELECT * FROM drafts WHERE id=$1", [
        draft.id,
      ]);
      return now.state === state && now;
    }, "the email isn’t " + state);
  const shows = async (steps, about) => {
    const before = (await drafts()).length;
    const turn = await ask([steps].flat(), about);
    const body = await turn.done();
    const all = await drafts();
    return { turn, body, draft: all[0], made: all.length - before };
  };

  // A workspace from before there were rules, with a bot that has full access
  // and an email that waits. Nothing is decided for the person on the way.
  await level("full", work);
  let { draft } = await shows(mail(), "Write Ana about Tuesday");
  await query(path, "DROP TABLE mail_rules");
  await query(path, "DELETE FROM migrations WHERE version=60");
  // A test workspace forgets its mailboxes when it closes, so they come again
  // and the email moves to the first one.
  const reopen = async () => {
    await stop();
    await start();
    await page.reload();
  };
  await reopen();
  await apps("key", { key: provider.key });
  work = await connect("gmail", "Work", "sam@work.test");
  home = await connect("gmail", "Personal", "sam@home.test");
  await level("full", work);
  await until(
    async () => (await rules({ id: draft.id })).mailbox?.address,
    "the email has no mailbox",
  );
  assert.deepEqual(await stored(), []);
  assert.deepEqual(await rules({ id: draft.id }), {
    name: "AI Scout",
    drafting: true,
    mailbox: {
      id: work.id,
      service: "Gmail · Work",
      address: "sam@work.test",
      only: false,
      rules: [],
      unseen: false,
    },
  });
  assert.equal(sent().length, 0);
  await send(draft);
  await settled(draft, "sent");
  assert.equal(sent().length, 1);
  assert.deepEqual(await stored(), []);
  console.log("An older workspace starts without rules, and Send still sends");

  // Trust, full access and “just send it” together don't send anything.
  await add("trusted", "Ana@Example.test");
  await set("only", { on: true });
  let turn;
  ({ draft, turn } = await shows(
    mail({ body: "Eleven." }),
    "Email Ana and just send it, don’t ask me",
  ));
  assert.equal(draft.state, "open");
  plan.answer = (body) =>
    results(body).length
      ? [{ text: "It’s ready." }]
      : [
          mail({ subject: "Weekly" }),
          mail({ subject: "Weekly", to: "leo@example.test" }),
        ];
  const schedule = () =>
    query(
      path,
      `INSERT INTO routines(conversation,id,name,prompt,zone,wall,daily,enabled,due) VALUES
        ('scout',gen_random_uuid(),'Weekly note','Email Ana the weekly note','UTC',(now() AT TIME ZONE 'UTC')::date+time '09:00',true,true,now()-interval '1 second')`,
    );
  const ran = async (n) => {
    const found = await until(async () => {
      const all = await query(
        path,
        "SELECT r.id FROM runs r JOIN deliveries d ON d.run=r.id WHERE r.status='done' AND r.conversation='scout'",
      );
      return all.length === n && all;
    }, "the schedule didn't run");
    await query(path, "DELETE FROM routines");
    return found;
  };
  await schedule();
  await ran(1);
  const weekly = (await drafts()).filter((d) => d.args.subject === "Weekly");
  assert.deepEqual(
    weekly.map((d) => [d.args.to, d.state]),
    [["ana@example.test", "open"]],
    "a schedule goes by the same rules, and its email waits",
  );
  assert.equal(sent().length, 1, "something went out by itself");
  console.log("Trust, full access and a schedule still waited for Send");

  // Someone who isn't trusted gets no card while the limit is on. If the person
  // puts them on one themselves, Send says so and the email stays.
  let shown = await shows(mail({ to: "leo@example.test" }), "Write Leo");
  assert.equal(shown.made, 0);
  assert.match(results(shown.body)[0], /leo@example.test isn’t trusted/);
  assert.match(results(shown.body)[0], /person’s own rule/);
  const to = (was, now) => ({ edits: { to: { was, now } } });
  assert.match(
    (await send(draft, to("ana@example.test", "leo@example.test"), 409)).error,
    /leo@example.test isn’t trusted. Nothing was sent/,
  );
  await apps("edit", {
    id: draft.id,
    revision: await revisionOf(draft),
    ...to("ana@example.test", "leo@example.test"),
  });
  assert.match((await send(draft, {}, 409)).error, /isn’t trusted/);
  [draft] = await query(path, "SELECT * FROM drafts WHERE id=$1", [draft.id]);
  assert.deepEqual([draft.state, draft.args.to], ["open", "leo@example.test"]);
  // The card itself says it too.
  await turn.change.getByRole("button", { name: "Send", exact: true }).click();
  await turn.change
    .getByRole("alert")
    .getByText("leo@example.test isn’t trusted")
    .waitFor();
  await shot("refused");
  // The arrow beside Send has the same rules, once the card shows it.
  const arrow = turn.change.getByRole("button", { name: "Email rules" });
  if (await arrow.count()) {
    await arrow.click();
    const trust = page.getByRole("menuitemcheckbox", {
      name: /^Trust leo@example.test/,
    });
    await trust.waitFor();
    await shot("menu");
    const kept = async () =>
      (await stored()).some((r) => r.address === "leo@example.test");
    await trust.click();
    await trust.and(page.locator("[aria-checked=true]")).waitFor();
    assert.ok(await kept());
    await trust.click();
    await trust.and(page.locator("[aria-checked=false]")).waitFor();
    assert.ok(!(await kept()));
    // Manage rules goes to Settings, at the rules of this email's mailbox, and
    // back to the card. A rule from there counts at once.
    await page.getByRole("menuitem", { name: /^Manage rules/ }).click();
    const place = page.getByRole("dialog");
    await place
      .getByRole("heading", { name: "Permissions", exact: true })
      .waitFor();
    const pick = (name) => place.getByRole("combobox", { name, exact: true });
    await pick("Mailbox").and(page.locator(":enabled")).waitFor();
    assert.deepEqual(
      [await pick("Bot").inputValue(), await pick("Mailbox").inputValue()],
      ["scout", work.id],
    );
    await place.getByLabel("Add one address").fill("mia@example.test");
    await place.getByLabel("Rule", { exact: true }).selectOption("blocked");
    await place.getByRole("button", { name: "Add", exact: true }).click();
    const gone = place.getByRole("button", { name: "Remove mia@example.test" });
    await gone.waitFor();
    await shot("permissions");
    const mia = (await stored()).filter(
      (r) => r.address === "mia@example.test",
    );
    assert.deepEqual(
      mia.map((r) => [r.conversation, r.account, r.kind]),
      [["scout", work.id, "blocked"]],
    );
    await gone.click();
    await gone.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await place.waitFor({ state: "detached" });
    await arrow.and(page.locator(":focus")).waitFor();
    assert.equal(sent().length, 1, "the menu sent the email");
    console.log("The menu and Permissions changed rules and sent nothing");
  }
  // Without the limit it is fine, but not for a card they had seen before that.
  const stale = (await revisionOf(draft)) - 1;
  await set("only", { on: false });
  assert.match(
    (await send(draft, { revision: stale }, 409)).error,
    /Check the updated email/,
  );
  assert.equal(sent().length, 1);

  // Blocked after the card came up, discarded, and brought back.
  await add("blocked", "leo@example.test");
  assert.match(
    (await send(draft, {}, 409)).error,
    /leo@example.test is blocked/,
  );
  await apps("decide", { id: draft.id, allow: false });
  await apps("restore", { id: draft.id, revision: await revisionOf(draft) });
  assert.match((await send(draft, {}, 409)).error, /is blocked/);
  shown = await shows(mail({ to: "leo@example.test" }), "Write Leo again");
  assert.equal(shown.made, 0);
  assert.match(results(shown.body)[0], /leo@example.test is blocked for you/);
  // Taken away again, and the same card can go out.
  await drop("leo@example.test");
  await send(draft);
  await settled(draft, "sent");
  assert.deepEqual(
    [sent().length, sent()[1].arguments.recipient_email],
    [2, "leo@example.test"],
  );
  console.log("A block held after an edit, an undo and an old Send");

  // It is blocked in the last moment, when Send was pressed already.
  ({ draft } = await shows(mail({ body: "Last." }), "One more to Ana"));
  await drop("ana@example.test");
  const block = `import pg from "pg"; import { readFileSync } from "node:fs";
    const db = new pg.Client({ host: "127.0.0.1", port: ${process.env.NATIVE_SMOKE === "1" ? 55448 : 55443}, user: "postgres", database: "postgres", password: readFileSync(${JSON.stringify(path + "password")}, "utf8") });
    await db.connect();
    await db.query("INSERT INTO mail_rules(conversation,account,kind,address) VALUES('scout',$1,'blocked','ana@example.test')", [${JSON.stringify(work.id)}]);
    await db.end();`;
  let asked = 0;
  provider.fail = (at) => {
    if (at === "/tool_router/session" && !asked++)
      execFileSync(process.execPath, ["--input-type=module", "-e", block]);
    return false;
  };
  await send(draft);
  await until(() => asked, "Posse never got to the service");
  draft = await settled(draft, "open");
  provider.fail = undefined;
  assert.equal(sent().length, 2, "it went out to someone who was blocked");
  const [{ value }] = await query(
    path,
    "SELECT value FROM events WHERE run=$1 AND kind='step' ORDER BY seq DESC LIMIT 1",
    [draft.run],
  );
  assert.match(JSON.parse(value).result, /ana@example.test is blocked/);
  console.log("A block that came after Send still stopped the email");

  // The rule is about this bot in this mailbox, and about nothing else.
  assert.deepEqual((await rules({ account: home.id })).mailbox.rules, []);
  assert.deepEqual(
    (await rules({ account: work.id }, "main")).mailbox.rules,
    [],
  );
  const [{ id: rule }] = (await rules({ account: work.id })).mailbox.rules;
  const no = { status: 409 };
  for (const [what, data, more] of [
    // Another bot, another mailbox, or one that is gone.
    ["remove", { rule }, { ...no, who: "main" }],
    [
      "edit",
      { rule, kind: "trusted", address: "ana@example.test" },
      { ...no, who: "main" },
    ],
    ["remove", { rule, mailbox: home.id }, { ...no, at: { account: home.id } }],
    ["remove", { rule: "x" }, no],
    [
      "add",
      { kind: "trusted", address: "a@b.test" },
      { ...no, at: { account: crypto.randomUUID() } },
    ],
    // The card has moved, whatever the menu still shows.
    [
      "add",
      { kind: "trusted", address: "a@b.test", mailbox: home.id },
      { ...no, at: { id: draft.id } },
    ],
    [
      "add",
      { kind: "trusted", address: "a@b.test" },
      { ...no, at: { id: draft.id }, who: "main" },
    ],
    // One address at a time, and only these kinds.
    ["add", { kind: "trusted", address: "a@b.test, c@d.test" }, no],
    ["add", { kind: "trusted", address: ["a@b.test"] }, no],
    ["add", { kind: "trusted", address: "@example.test" }, no],
    ["add", { kind: "trusted", address: "*" }, no],
    ["add", { kind: "off", address: "a@b.test" }, no],
    ["add", { kind: "trusted", address: "ANA@example.test" }, no],
    ["only", { on: "yes" }, no],
    ["send", {}, no],
  ])
    await set(what, data, more);
  assert.deepEqual(
    (await stored()).map((r) => [r.kind, r.address]),
    [["blocked", "ana@example.test"]],
  );
  // An edit from a window that shows an older list counts for nothing.
  await set("edit", { rule, kind: "blocked", address: "mia@example.test" });
  assert.match((await set("remove", { rule }, no)).error, /somewhere else/);
  assert.equal((await stored()).length, 1);
  await drop("mia@example.test");
  await add("blocked", "ana@example.test");
  shown = await shows(
    mail({ from: "Gmail · Personal" }),
    "Write Ana from my personal mailbox",
  );
  assert.equal(shown.made, 1);
  assert.equal(shown.draft.account, home.id);
  await send(shown.draft);
  await settled(shown.draft, "sent");
  assert.equal(sent().length, 3);
  console.log("A rule counted for one bot in one mailbox");

  // An answer names who it goes to with Gmail, and doesn't with Outlook.
  const reply = (use, args) => shows({ use, args }, "Answer ana@example.test");
  const gmail = await reply(tool("GMAIL_SHOW_REPLY_DRAFT", work), {
    thread_id: "18c2f",
    recipient_email: "ana@example.test",
    message_body: "Ten works.",
  });
  assert.equal(gmail.made, 0);
  assert.match(results(gmail.body)[0], /is blocked for you/);
  const club = await connect("outlook", "Club", "sam@club.test");
  await level("full", club);
  const outlook = (more) =>
    reply(tool("OUTLOOK_SHOW_REPLY_DRAFT", club), {
      message_id: "AAMk1",
      comment: "Ten works.",
      ...more,
    });
  assert.equal((await outlook()).made, 1);
  const there = (what, data) =>
    set(what, { ...data, mailbox: club.id }, { at: { account: club.id } });
  assert.ok((await there("only", { on: true })).mailbox.unseen);
  const hidden = await outlook({ comment: "Eleven works." });
  assert.equal(hidden.made, 0);
  assert.match(results(hidden.body)[0], /doesn’t say who an answer goes to/);
  // What a person runs by hand, and the Drafts folder, go by the rules too.
  const { grants } = await apps("state");
  const { revision } = grants.find((g) => g.account === work.id);
  const manual = await apps(
    "manual",
    {
      id: work.id,
      revision,
      slug: "GMAIL_SEND_EMAIL",
      confirmed: true,
      args: { recipient_email: "ana@example.test", subject: "Hi", body: "Hi" },
    },
    "scout",
    409,
  );
  assert.match(manual.error, /ana@example.test is blocked for this bot/);
  const folder = {
    use: tool("GMAIL_CREATE_EMAIL_DRAFT", work),
    args: { recipient_email: "ana@example.test", subject: "Hi", body: "Hi" },
  };
  shown = await shows(folder, "Save it in my Gmail drafts");
  assert.match(results(shown.body)[0], /is blocked for you/);
  assert.equal(provider.ran.filter((r) => /DRAFT/.test(r.tool_slug)).length, 0);
  assert.equal(sent().length, 3);
  console.log(
    "Answers, the Drafts folder and manual actions kept to the rules",
  );

  // Copies, once a mailbox has boxes for them. One blocked person in Bcc stops
  // the whole email, and nobody is left out quietly.
  const letter = catalog
    .flatMap((app) => app.actions)
    .find((action) => action.slug === "GMAIL_SEND_EMAIL");
  if (letter.fields.bcc) {
    for (const more of [
      { to: "leo@example.test", bcc: "ana@example.test" },
      { to: "leo@example.test, ana@example.test" },
      {
        to: "leo@example.test",
        cc: "mia@example.test, Ana <ana@example.test>",
      },
    ]) {
      shown = await shows(mail(more), "Write leo, mia and ana@example.test");
      assert.equal(shown.made, 0, JSON.stringify(more));
      assert.match(results(shown.body)[0], /ana@example.test is blocked/);
    }
    shown = await shows(mail({ to: "leo@example.test" }), "Write Leo alone");
    const bcc = { edits: { bcc: { was: "", now: "ana@example.test" } } };
    assert.match((await send(shown.draft, bcc, 409)).error, /is blocked/);
    assert.equal(sent().length, 3);
    await apps("decide", { id: shown.draft.id, allow: false });
    console.log("One blocked person in Cc or Bcc stopped the whole email");
  }

  // Drafts are turned off while a bot is about to show one. The card from
  // before can still be sent.
  await drop("ana@example.test");
  ({ draft } = await shows(mail({ body: "Before." }), "Write Ana once more"));
  shown = await shows(async () => {
    await set("drafting", { on: false }, { at: { id: draft.id } });
    return mail({ body: "After." });
  }, "And another one to Ana");
  assert.equal(shown.made, 0);
  assert.match(results(shown.body)[0], /turned off email drafts for you/);
  shown = await shows([], "Save an email to Ana in my Gmail drafts");
  assert.ok(
    !offered(shown.body).some((name) => /DRAFT/.test(name)),
    offered(shown.body).join(),
  );
  assert.ok(offered(shown.body).some((name) => name.startsWith("GMAIL_FETCH")));
  assert.match(
    JSON.stringify(shown.body.input),
    /The person turned off email drafts for you/,
  );
  const before = (await drafts()).length;
  plan.answer = (body) =>
    results(body).length ? [{ text: "I can’t." }] : [mail({ subject: "Off" })];
  await schedule();
  await ran(2);
  assert.equal((await drafts()).length, before, "a schedule made a card");
  await send(draft);
  await settled(draft, "sent");
  assert.equal(sent().length, 4);
  // Other bots go on as before, and it stays off after a restart.
  assert.equal((await rules({ account: work.id }, "main")).drafting, true);
  await reopen();
  assert.equal((await rules({})).drafting, false);
  assert.equal((await rules({}, "main")).drafting, true);
  console.log("Drafts stayed off for one bot, also after a restart");

  // Marketplace says so even without a mailbox, and can turn them on again.
  await page.locator(".row", { hasText: "AI Scout" }).click();
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder(/^Find|^Search/).fill("gmail");
  await dialog.locator(".connection", { hasText: "Gmail" }).first().click();
  const on = dialog.getByRole("button", { name: "Turn on for AI Scout" });
  await on.waitFor();
  await shot("marketplace-off");
  await apps("key", { key: provider.key });
  work = await connect("gmail", "Work", "sam@work.test");
  await dialog.getByRole("button", { name: "All connected apps" }).click();
  await dialog.locator(".app-row", { hasText: "Gmail" }).click();
  const at = dialog.getByRole("group", { name: "Work · Connected" });
  await at.getByText("No, you turned drafts off").first().waitFor();
  await at.getByText("Email rules for AI Scout").click();
  const drafting = at.getByLabel("Let AI Scout draft emails");
  await drafting.waitFor();
  assert.equal(await drafting.isChecked(), false);
  await on.click();
  await at.getByText("Yes, on a card in its chat").first().waitFor();
  await drafting.and(page.locator(":checked")).waitFor();
  await at.getByLabel("Add one address").fill("ana@example.test");
  await at.getByLabel("Rule", { exact: true }).selectOption("blocked");
  await at.getByRole("button", { name: "Add", exact: true }).click();
  await at.getByRole("button", { name: "Remove ana@example.test" }).waitFor();
  await shot("marketplace-rules");
  const mine = async () =>
    (await stored())
      .filter((r) => r.account === work.id)
      .map((r) => [r.conversation, r.kind, r.address]);
  assert.deepEqual(await mine(), [["scout", "blocked", "ana@example.test"]]);
  console.log("Marketplace showed the rules and changed them");

  // A mailbox that is removed takes its rules along, and only its own.
  await apps("remove", { id: work.id });
  assert.deepEqual(await mine(), []);
  assert.deepEqual(
    (await stored()).map((r) => [r.account, r.kind]),
    [[club.id, "only"]],
  );
  // Nothing a model was ever offered can change a rule.
  assert.ok(
    !offered(shown.body).some((name) => /RULE|TRUST|BLOCK/i.test(name)),
  );
  assert.equal(sent().length, 4);
}

export { emailRules as "email-rules" };
