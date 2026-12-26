// Settings, under Permissions, in the whole window: the way there from an email
// on its card and back, one bot and one mailbox at a time, access to apps, and
// mailboxes that are missing, signed out or gone. The controller only exists
// inside the page, so no port is used, nothing is sent and no window shows.
// Usage: npm run build && node --import tsx lab/permissions.mjs
// MAIL_SHOTS=<folder> also takes pictures. ONLY=direct,bots runs some parts.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const bots = [
  bot("main", "Chief of Staff", { private_display: "main" }),
  bot("scout", "Scout", { private_display: "scout", generation: 4 }),
  bot("aria", "Aria", { auth: "none", remote_model: null, model: "qwen" }),
];
const step = {
  n: 1,
  title: "Send email",
  service: "Gmail",
  write: true,
  ask: "11111111-1111-4111-8111-111111111111",
  state: "draft",
  revision: 1,
  asked: [
    ["From", "sam@home.test"],
    ["To", "ana@example.test"],
    ["Cc", "leo@example.test"],
    ["Subject", "Tuesday"],
    ["Message", "Ten works."],
  ],
};
let seq = 10;
const row = (kind, run, value) => ({
  seq: ++seq,
  kind,
  run,
  value: typeof value === "string" ? value : JSON.stringify(value),
  created: "2026-12-25T09:00:00Z",
});
const talk = (n) =>
  Array.from({ length: n }, (_, i) => [
    row("user", "r" + i, `Question ${i}`),
    row("text", "r" + i, "Some words to read here. ".repeat(40)),
    row("done", "r" + i, ""),
  ]).flat();
const events = () => ({
  scout: [
    ...talk(6),
    row("user", "mail", "Write Ana"),
    row("step", "mail", step),
    row("text", "mail", "Here it is."),
    row("done", "mail", ""),
    ...talk(2).map((r) => ({ ...r, run: "late" + r.run })),
  ],
});
const account = (id, app, label, more) => ({
  id,
  app,
  label,
  active: true,
  ...more,
});
const linked = () => ({
  configured: true,
  personal: "Test",
  durable: true,
  accounts: [
    account("work", "gmail", "Work", { address: "sam@work.test" }),
    account("home", "gmail", "Personal", { address: "sam@home.test" }),
    account("team", "slack", "Team"),
  ],
  grants: [
    { conversation: "scout", account: "work", level: "read", revision: "a" },
    { conversation: "scout", account: "team", level: "ask", revision: "b" },
    { conversation: "main", account: "team", level: "full", revision: "c" },
  ],
});
// Posse's part for emails and apps, as controller/connected-apps.ts does it:
// rules belong to one bot in one mailbox, and a request with an old version of
// anything is refused.
function rulesAndApps() {
  if (!window.mock) return;
  let n = 0;
  const all = (window.rules = {
    // By bot, and by bot and mailbox.
    off: [],
    at: {},
    // The mailbox of the email on the card.
    seat: "home",
    slow: 0,
  });
  const box = (bot, id) =>
    (all.at[bot + " " + id] ??= { only: false, rules: [] });
  const no = (error) =>
    new Response(JSON.stringify({ error }), { status: 409 });
  mock.app = async (b, bot) => {
    if (all.slow) await new Promise((ok) => setTimeout(ok, all.slow));
    const { apps } = mock;
    apps.undrafted = [...all.off];
    if (b.op === "state" && b.policy)
      return { mode: "usual", rules: [], log: [], more: false };
    if (b.op === "access") {
      const grant = apps.grants.find(
        (g) => g.account === b.id && g.conversation === bot,
      );
      const known = mock.roster.bots.find((x) => x.id === bot);
      if (
        grant
          ? grant.revision !== b.revision
          : b.generation !== known.generation
      )
        return no("This changed somewhere else. Check it and try again.");
      apps.grants = apps.grants.filter((g) => g !== grant);
      if (b.level !== "off")
        apps.grants.push({
          conversation: bot,
          account: b.id,
          level: b.level,
          revision: "n" + ++n,
        });
      return apps;
    }
    if (!["mailRules", "mailRule"].includes(b.op)) return;
    if (b.id && bot !== "scout") return no("This email isn’t here anymore.");
    const id = b.id ? all.seat : (b.account ?? null);
    const a = apps.accounts.find((x) => x.id === id);
    if (id && !a) return no("Connect a mailbox first.");
    if (b.op === "mailRule") {
      if (b.do === "drafting")
        all.off = [...all.off.filter((x) => x !== bot), ...(b.on ? [] : [bot])];
      else {
        if (!a || b.mailbox !== id) return no("Another mailbox now.");
        const at = box(bot, id);
        if (b.do === "only") at.only = b.on;
        else {
          at.rules = at.rules.filter((r) => r.id !== b.rule);
          if (b.do !== "remove")
            at.rules.push({ id: "r" + ++n, kind: b.kind, address: b.address });
        }
      }
    }
    return {
      name: mock.roster.bots.find((x) => x.id === bot).name,
      drafting: !all.off.includes(bot),
      mailbox: a
        ? {
            id,
            service: "Gmail · " + a.label,
            address: a.address,
            unseen: false,
            ...box(bot, id),
          }
        : null,
    };
  };
}

const browser = await chromium.launch();
const out = process.env.MAIL_SHOTS;
async function open(options = {}, more = {}) {
  const page = await openPage(
    browser,
    workspace(bots, { events: events(), apps: linked(), ...more }),
    { still: true, ...options, before: rulesAndApps },
  );
  await page.locator(".composer textarea").waitFor();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const pick = (name) => dialog.getByRole("combobox", { name, exact: true });
  return {
    page,
    dialog,
    botChoice: pick("Bot"),
    mailbox: pick("Mailbox"),
    heading: dialog.getByRole("heading", {
      name: "Email drafts and recipients",
    }),
    card: page.locator(".change.mail"),
    arrow: page.getByRole("button", { name: "Email rules" }),
    chats: async (name) => {
      if ((options.width ?? 1220) < 641)
        await page.getByRole("button", { name: "Bots", exact: true }).click();
      await page.locator(`.row[data-bot-name="${name}"]`).click();
    },
    group: (name) => dialog.getByRole("group", { name, exact: true }),
    // What was asked, without what only reads.
    changes: () =>
      page.evaluate(() => {
        const calls = mock.calls.slice(mock.checked ?? 0);
        mock.checked = mock.calls.length;
        return calls
          .filter(
            (c) =>
              c.path === "/integrations" &&
              !["state", "mailRules"].includes(c.body.op),
          )
          .map(({ bot, body: { action, ...body } }) => ({ bot, ...body }));
      }),
    shot: async (what) => {
      if (out)
        await page.screenshot({ path: `${out}/permissions-${what}.png` });
    },
    // From the arrow beside Send.
    async manage() {
      await page.getByRole("button", { name: "Email rules" }).click();
      await page.getByRole("menuitem", { name: /^Manage rules/ }).click();
      await dialog.waitFor();
    },
    async settings() {
      await page.locator(".account-link").click();
      await page
        .getByRole("menuitem", { name: "Settings", exact: true })
        .click();
      await dialog.getByRole("button", { name: "Permissions" }).click();
    },
    async done() {
      assert.deepEqual(page.problems, []);
      assert.deepEqual(
        await page.evaluate(() =>
          mock.calls.filter((c) => c.body.op === "decide"),
        ),
        [],
        "something decided about the email",
      );
      await page.context().close();
    },
  };
}
const focused = (what) => what.evaluate((el) => el === document.activeElement);
const atTop = (heading) =>
  heading.evaluate((el) => {
    const pane = el.closest(".preference-page").getBoundingClientRect();
    return Math.round(el.getBoundingClientRect().top - pane.top);
  });
const settled = async (read, wanted, what) => {
  let last;
  for (let i = 0; i < 60; i++) {
    last = await read();
    if (JSON.stringify(last) === JSON.stringify(wanted)) return;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  assert.deepEqual(last, wanted, what);
};

const parts = {
  async policy() {
    for (const dark of [true, false]) {
      const data = linked();
      data.accounts.push(account("tasks", "todoist", "Work"));
      data.grants.push({
        conversation: "main",
        account: "tasks",
        level: "ask",
        revision: "current",
      });
      const app = await open(
        { dark, width: dark ? 1220 : 390 },
        { apps: data },
      );
      const { page, dialog } = app;
      await page.evaluate(() => {
        const old = mock.app;
        const view = { mode: "usual", rules: [], log: [], more: false };
        mock.app = (b, bot) => {
          if (b.policy) return view;
          if (b.op !== "policyChange") return old(b, bot);
          if (b.do === "add") view.rules.push({ ...b, id: "rule" });
          if (b.do === "remove")
            view.rules = view.rules.filter((r) => r.id !== b.rule);
          if (b.do === "part")
            view.rules.push({
              account: null,
              subject: b.part,
              effect: b.choice,
            });
          if (b.do === "mode") view.mode = b.mode;
          if (b.do === "revoke") mock.apps.grants = [];
          view.log.unshift({
            id: String(view.log.length),
            at: new Date().toISOString(),
            title: b.do,
            result: "setting",
          });
          return view;
        };
      });
      if (!dark)
        await page.getByRole("button", { name: "Bots", exact: true }).click();
      await app.settings();
      const review = dialog.locator(".permission-review");
      await review.getByText("Add an app rule").click();
      await review
        .getByRole("combobox", { name: "Account", exact: true })
        .selectOption("tasks");
      await review
        .getByRole("combobox", { name: "Action", exact: true })
        .selectOption("TODOIST_CREATE_TASK");
      await review
        .getByRole("combobox", { name: "Rule", exact: true })
        .selectOption("never");
      const add = review.getByRole("button", { name: "Add Never ask rule" });
      assert.ok(await add.isDisabled());
      await review.getByLabel("Project ID").fill("demo");
      await add.click();
      await review.getByText(/Project ID demo/).waitFor();
      await review.getByLabel("Review mode").selectOption("everything");
      await review.getByText("Never ask · Paused").waitFor();
      await review.getByRole("button", { name: /Remove Never ask/ }).click();
      await review.getByLabel("Files you attach").selectOption("block");
      await settled(
        () => review.getByLabel("Files you attach").inputValue(),
        "block",
      );
      await review.getByText("Permission history", { exact: true }).click();
      await review.locator("li").first().waitFor();
      await review.getByText("You don’t have a vault.").waitFor();
      await review.getByText(/Revoke apps, vault and local keys/).click();
      await review.getByText(/access to entries in your vault/).waitFor();
      await review.getByText("Confirm revocation").click();
      await settled(() => page.evaluate(() => mock.apps.grants.length), 0);
      assert.ok(
        await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      await app.done();
    }
    console.log(
      "Review, scoped rules, files, history and revocation worked in both themes",
    );
  },

  // From the card to its rules and back, with everything where it was.
  async direct() {
    for (const [width, dark] of [
      [1220, true],
      [1220, false],
      [390, true],
      [390, false],
      [320, true],
    ]) {
      const app = await open({ width, dark, height: width < 641 ? 700 : 800 });
      const { page, dialog, card, arrow, heading, mailbox } = app;
      await app.chats("Scout");
      const subject = card.getByRole("textbox", { name: "Subject" });
      await subject.fill("Tuesday at ten");
      const composer = page.locator(".composer textarea");
      await composer.fill("Half a thought");
      // Like a reader, with the wheel. Anything else counts as the chat’s own.
      const pane = page.locator(".direct article");
      await pane.hover();
      const inSight = () =>
        arrow.evaluate((el) => {
          const { top, bottom } = el.getBoundingClientRect();
          return top > 90 && bottom < innerHeight - 110;
        });
      for (let i = 0; i < 80 && !(await inSight()); i++) {
        await page.mouse.wheel(0, -120);
        await page.waitForTimeout(20);
      }
      assert.ok(await inSight(), "the arrow isn’t in sight");
      await page.waitForTimeout(150);
      const before = await pane.evaluate((el) => el.scrollTop);
      assert.ok(before > 0, "the chat isn’t scrolled");
      await app.changes();
      await app.manage();
      // Right at the rules, for this bot and the mailbox of this very email,
      // which isn’t the first one and not the one the bot can read.
      assert.equal(await app.botChoice.inputValue(), "scout");
      await mailbox.waitFor();
      assert.equal(await mailbox.inputValue(), "home");
      assert.ok(await focused(heading));
      await dialog.getByText("Scout in sam@home.test").waitFor();
      await settled(() => atTop(heading), 14, "the rules aren’t in sight");
      assert.equal(
        await dialog
          .getByRole("button", { name: "Permissions" })
          .getAttribute("aria-current"),
        "page",
      );
      assert.ok(
        await dialog.evaluate((el) =>
          [el, el.querySelector(".preference-page")].every(
            (x) => x.scrollWidth <= x.clientWidth,
          ),
        ),
        "something is cut off at " + width,
      );
      await app.shot(`direct-${width}-${dark ? "dark" : "light"}`);
      // The people on this email, with one press each, and only here.
      await dialog
        .getByRole("button", { name: "Block leo@example.test" })
        .click();
      await dialog
        .getByRole("button", { name: "Remove leo@example.test" })
        .waitFor();
      await dialog.getByText("leo@example.test in sam@home.test").waitFor();
      const [change] = (await app.changes()).filter((c) => c.op === "mailRule");
      assert.deepEqual(change, {
        bot: "scout",
        op: "mailRule",
        account: "home",
        do: "add",
        mailbox: "home",
        kind: "blocked",
        address: "leo@example.test",
      });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.ok(await focused(arrow), "the keyboard is somewhere else");
      assert.equal(await subject.inputValue(), "Tuesday at ten");
      assert.equal(await composer.inputValue(), "Half a thought");
      assert.equal(await pane.evaluate((el) => el.scrollTop), before);
      // The menu knows the new rule.
      await arrow.click();
      await page
        .getByRole("menuitem", { name: /leo@example.test is blocked/ })
        .click();
      await heading.waitFor();
      await dialog.getByRole("button", { name: "Close" }).click();
      assert.ok(await focused(arrow));
      await app.done();
    }
    console.log("Manage rules opened the right rules and left the chat alone");
  },
  // Another bot or mailbox shows its own rules, and never someone from the email.
  async bots() {
    const app = await open();
    const { page, dialog, mailbox, botChoice } = app;
    await app.chats("Scout");
    await app.manage();
    await dialog.getByText("Scout in sam@home.test").waitFor();
    const trust = dialog.getByRole("button", {
      name: "Trust ana@example.test",
    });
    await trust.click();
    await dialog
      .getByText("ana@example.test in sam@home.test. You still press Send")
      .waitFor();
    // Something half typed belongs to the bot it was typed for.
    await dialog.getByLabel("Add one address").fill("mia@example.test");
    await botChoice.selectOption("main");
    await dialog.getByText("Chief of Staff in sam@home.test").waitFor();
    assert.equal(
      await dialog.getByText("example.test", { exact: false }).count(),
      0,
    );
    assert.equal(await dialog.getByLabel("Add one address").inputValue(), "");
    assert.equal(await mailbox.inputValue(), "home");
    await app.changes();
    await dialog.getByLabel("Only trusted people").click();
    await dialog
      .getByText("Everyone who isn’t trusted in sam@home.test")
      .waitFor();
    assert.deepEqual(await app.changes(), [
      {
        bot: "main",
        op: "mailRule",
        account: "home",
        do: "only",
        mailbox: "home",
        on: true,
      },
    ]);
    // Slow answers for the bot that was left mean nothing.
    await page.evaluate(() => (rules.slow = 250));
    await botChoice.selectOption("scout");
    await botChoice.selectOption("main");
    await page.waitForTimeout(700);
    await page.evaluate(() => (rules.slow = 0));
    await dialog.getByText("Chief of Staff in sam@home.test").waitFor();
    assert.equal(await dialog.getByText("ana@example.test").count(), 0);
    // Back to the first bot, in its other mailbox. The people on the email are
    // about the first mailbox only.
    await botChoice.selectOption("scout");
    await dialog
      .getByRole("button", { name: "Remove ana@example.test" })
      .waitFor();
    await dialog
      .getByRole("button", { name: "Trust leo@example.test" })
      .waitFor();
    await mailbox.selectOption("work");
    await dialog.getByText("Scout in sam@work.test").waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: /example.test$/ }).count(),
      0,
    );
    assert.deepEqual(await page.evaluate(() => rules.at), {
      "scout home": {
        only: false,
        rules: [{ id: "r1", kind: "trusted", address: "ana@example.test" }],
      },
      "scout work": { only: false, rules: [] },
      "main home": { only: true, rules: [] },
      "main work": { only: false, rules: [] },
    });
    await page.keyboard.press("Escape");
    // The open chat is still the same one.
    await app.card.waitFor();
    await app.done();
    console.log("Each bot and mailbox kept its own rules");
  },
  // The page by itself, with app access that asks before it lets anything go.
  async access() {
    const app = await open({ height: 1500 });
    const { page, dialog, botChoice } = app;
    await app.chats("Scout");
    await app.settings();
    await app.group("Slack · Team").waitFor();
    assert.equal(await botChoice.inputValue(), "scout");
    // The mailbox this bot can read comes first.
    assert.equal(await app.mailbox.inputValue(), "work");
    for (const name of [
      "What asks first",
      "Exceptions for Scout",
      "Email drafts and recipients",
      "Connected apps",
      "On this computer",
    ])
      await dialog.getByRole("heading", { name }).waitFor();
    await dialog.getByText("Go out only when you press Send").waitFor();
    await dialog.getByText("Changes in Slack · Team").waitFor();
    await app.shot("page");
    const apps = dialog.getByRole("heading", { name: "Connected apps" });
    await apps.evaluate((el) => el.scrollIntoView());
    await app.shot("page-apps");
    await dialog.getByText("Local apps & scripts").scrollIntoViewIfNeeded();
    await app.shot("page-computer");
    const slack = app.group("Slack · Team").getByLabel(/^Access for/);
    const sure = dialog.getByRole("button", { name: "Allow without asking" });
    await app.changes();
    // Full access takes a second yes, and Escape is a no.
    await slack.selectOption("full");
    await sure.waitFor();
    assert.equal(await slack.inputValue(), "ask");
    await page.keyboard.press("Escape");
    await sure.waitFor({ state: "detached" });
    assert.ok(await dialog.isVisible());
    await slack.selectOption("full");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.deepEqual(await app.changes(), []);
    // A question about one bot isn't there for the next one.
    await slack.selectOption("full");
    await botChoice.selectOption("main");
    await dialog
      .getByText("Listed changes in Slack · Team, without asking")
      .waitFor();
    assert.equal(await sure.count(), 0);
    await botChoice.selectOption("scout");
    await slack.selectOption("full");
    await sure.click();
    await slack.and(page.locator(":enabled")).waitFor();
    await settled(() => slack.inputValue(), "full");
    assert.deepEqual(await app.changes(), [
      {
        bot: "scout",
        op: "access",
        id: "team",
        level: "full",
        revision: "b",
        generation: 4,
      },
    ]);
    // Changed in another window: nothing is saved over it, and it shows.
    await page.evaluate(() => {
      mock.apps.grants = mock.apps.grants.map((g) =>
        g.conversation === "scout" && g.account === "team"
          ? { ...g, level: "read", revision: "z" }
          : g,
      );
    });
    await slack.selectOption("ask");
    await dialog
      .getByRole("alert")
      .getByText("changed somewhere else")
      .waitFor();
    await settled(() => slack.inputValue(), "read");
    // An unfolded part folds first, then Settings closes.
    const more = dialog.getByText("What Scout can do with Team");
    await more.click();
    await page.keyboard.press("Escape");
    assert.equal(
      await more.evaluate((el) => el.closest("details").open),
      false,
    );
    // A bot whose model can't use apps isn't said to.
    await botChoice.selectOption("aria");
    await dialog.getByText("Aria’s model can’t use apps by itself").waitFor();
    await dialog.getByText("This bot has none").waitFor();
    assert.equal(await dialog.getByText("Aria’s computer").count(), 0);
    // Marketplace and back, with the same bot.
    await botChoice.selectOption("main");
    await dialog
      .getByRole("button", { name: "Apps and tools in Marketplace" })
      .click();
    await page.getByRole("dialog", { name: "Marketplace" }).waitFor();
    await page.getByRole("button", { name: "Go back" }).click();
    await app.group("Slack · Team").waitFor();
    assert.equal(await botChoice.inputValue(), "main");
    await dialog.locator('[data-page="Marketplace"]:focus').waitFor();
    // The sandbox of the bot that was chosen, not of the open chat.
    await dialog
      .getByRole("button", { name: "Chief of Staff’s sandbox" })
      .click();
    await page.getByRole("dialog", { name: "Sandbox" }).waitFor();
    await settled(
      () =>
        page.evaluate(() =>
          mock.calls.filter((c) => c.path === "/sandbox").map((c) => c.bot),
        ),
      ["main"],
    );
    await app.done();
    console.log("Access took a second yes and kept to one bot");
  },
  // Without a mailbox, with one that is signed out, and with one that goes away.
  async missing() {
    let app = await open(
      {},
      { apps: { ...linked(), accounts: [], grants: [] } },
    );
    let { page, dialog } = app;
    await page.evaluate(() => (rules.seat = null));
    await app.chats("Scout");
    await app.manage();
    await dialog.getByText("Connect one first.").waitFor();
    assert.equal(await app.mailbox.count(), 0);
    const drafting = dialog.getByLabel("Let Scout draft emails");
    await drafting.click();
    await dialog.getByText("New email drafts, in any mailbox").waitFor();
    assert.deepEqual(await page.evaluate(() => rules.off), ["scout"]);
    await drafting.click();
    await dialog.getByText("No app is connected with Composio.").waitFor();
    assert.equal(await dialog.getByRole("combobox").count(), 7);
    await app.shot("nothing");
    await app.done();

    // Posse can't say which mailbox the email has, so nobody guesses.
    app = await open();
    ({ page, dialog } = app);
    await app.chats("Scout");
    await app.page.evaluate(() => (rules.seat = "gone"));
    await app.manage();
    await dialog.getByText("Choose a mailbox to see").waitFor();
    assert.equal(await app.mailbox.inputValue(), "");
    assert.equal(await dialog.getByLabel("Only trusted people").count(), 0);
    assert.equal(await dialog.getByText("On this email").count(), 0);
    // One that needs a new sign-in keeps its rules, and its access can wait.
    await page.evaluate(() => {
      Object.assign(mock.apps.accounts[0], { active: false, lapsed: true });
      window.dispatchEvent(new Event("focus"));
    });
    await dialog.getByText("Scout keeps its access for later.").waitFor();
    await app.mailbox.selectOption("work");
    await dialog.getByText("This mailbox needs a new sign-in").waitFor();
    await dialog.getByLabel("Only trusted people").waitFor();
    assert.equal(
      await app.group("Gmail · Work").getByRole("combobox").count(),
      0,
    );
    await app.shot("lapsed");
    // Someone removes it elsewhere. The page doesn't move on to another one.
    await page.evaluate(() => mock.apps.accounts.shift());
    await dialog.getByLabel("Only trusted people").click();
    await dialog.getByText("Choose a mailbox to see").waitFor();
    assert.equal(await app.mailbox.inputValue(), "");
    assert.deepEqual(
      await page.evaluate(() =>
        Object.values(rules.at).filter((x) => x.only || x.rules.length),
      ),
      [],
    );
    // Nobody there at all.
    await page.keyboard.press("Escape");
    await page.evaluate(() => (mock.app = () => Promise.reject(TypeError())));
    await app.settings();
    await dialog.getByRole("alert").getByText("Couldn’t reach Posse").waitFor();
    await dialog.getByRole("button", { name: "Try again" }).waitFor();
    assert.equal(await dialog.getByLabel("Only trusted people").count(), 0);
    await app.done();
    console.log("A missing, signed-out or removed mailbox was never guessed");
  },
};
try {
  const only = process.env.ONLY?.split(",");
  for (const [name, run] of Object.entries(parts))
    if (!only || only.includes(name)) await run();
} finally {
  await browser.close();
}
