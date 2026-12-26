// Connected apps in Marketplace: whose mailbox an account is, what each bot can
// do with it, and the terms in short parts. Everything here is made up.
// FLOW_OUT=name keeps screenshots in .lab/name.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const out = process.env.FLOW_OUT && ".lab/" + process.env.FLOW_OUT;
if (out) mkdirSync(out, { recursive: true });
const long = "Researcher for the northern harbor files";
assert.equal(long.length, 40);
const bots = [
  bot("main", "AI Chief"),
  bot("scout", "Scout"),
  bot("long", long),
  bot("asks", "Asks"),
  bot("full", "Full"),
  bot("key", "Keyed", { engine: "api", auth: "api-key" }),
];
const account = (id, label, more) => ({
  id,
  app: "gmail",
  label,
  active: true,
  ...more,
});
const grant = (conversation, level, to = "work") => ({
  conversation,
  account: to,
  level,
  revision: conversation + level,
});
const connected = {
  configured: true,
  personal: "Test",
  durable: true,
  accounts: [
    account("work", "Work", { address: "ana.work@example.test" }),
    account("home", "Personal"),
    account("old", "Old", {
      active: false,
      lapsed: true,
      address: "ana.old@example.test",
    }),
    account("new", "New", { active: false, signing: true }),
    account("sheet", "Numbers", { app: "googlesheets" }),
  ],
  grants: [
    grant("long", "read"),
    grant("asks", "ask"),
    grant("full", "full"),
    grant("key", "ask"),
    grant("scout", "full", "sheet"),
  ],
};
const empty = {
  configured: false,
  durable: true,
  accounts: [],
  grants: [],
};
const clean = (text) => text.replaceAll(/\s+/g, " ").trim();
const rowsOf = async (place) =>
  Object.fromEntries(
    await place
      .locator("dl > div")
      .evaluateAll((els) =>
        els.map((el) =>
          ["dt", "dd"].map((t) =>
            el.querySelector(t).innerText.replaceAll(/\s+/g, " ").trim(),
          ),
        ),
      ),
  );
async function open(browser, apps, name, options) {
  const page = await openPage(browser, workspace(bots, { apps }), options);
  const market = page.getByRole("button", { name: "Marketplace", exact: true });
  // On a narrow window the list has a screen of its own.
  if (options.width < 681)
    await page.getByRole("button", { name: "Bots", exact: true }).click();
  await market.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Connected apps/ }).click();
  await dialog.getByRole("button", { name: new RegExp("^" + name) }).click();
  await dialog.getByRole("heading", { name, exact: true }).waitFor();
  return { page, dialog };
}
// What looking at it asked the controller for.
const asked = (page) =>
  page.evaluate(() =>
    window.mock.calls
      .filter((c) => c.path === "/integrations" && c.body.action === "apps")
      .map((c) => c.body.op),
  );
// Nothing runs out of the window or over its neighbor.
const fits = async (dialog, where) =>
  assert.deepEqual(
    await dialog
      .locator(".app-panel")
      .evaluate((panel) => [
        panel.scrollWidth - panel.clientWidth,
        [...panel.querySelectorAll("dt, dd, legend, .mailbox, h4")].filter(
          (el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth,
        ).length,
      ]),
    [0, 0],
    where,
  );
const shot = async (dialog, name) => {
  if (!out) return;
  // High enough to see the whole of it without scrolling.
  const page = dialog.page();
  const before = page.viewportSize();
  await page.setViewportSize({ ...before, height: 3200 });
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.setViewportSize(before);
};

async function mailboxes(browser, options, name) {
  const { page, dialog } = await open(browser, connected, "Gmail", options);
  const card = (legend) =>
    dialog.locator("fieldset", {
      has: page.locator("legend", { hasText: legend }),
    });
  const work = card("Work · Connected");
  // The name, the address and how it stands, in one place.
  assert.match(
    clean(await work.innerText()),
    /^Work · Connected ana\.work@example\.test Gmail gave Posse this address\./,
  );
  assert.match(
    await card("Personal · Connected").locator(".mailbox").innerText(),
    /Address not confirmed here yet\s+“Personal” is only the name it has/,
  );
  assert.match(
    await card("Old · Needs a new sign-in").innerText(),
    /ana\.old@example\.test\s+The address from the last sign-in\./,
  );
  assert.equal(
    await card("New · Finish in your browser").locator(".mailbox").count(),
    0,
  );

  const can = async (who) => {
    await work
      .getByRole("combobox", { name: "Bot", exact: true })
      .selectOption(who);
    return rowsOf(
      work.getByRole("group", { name: /^What .+ can do with Work$/ }),
    );
  };
  const none = await can("scout");
  assert.match(none["Write a new email"], /^Yes, on a card in its chat/);
  assert.match(none["Read and search"], /^No Search email · Read email/);
  assert.equal(none["Answer an email"], "No, it can’t read the mailbox");
  assert.match(none["Other changes"], /^No Save draft$/);
  const reader = await can("long");
  assert.match(reader["Read and search"], /^Yes /);
  assert.equal(reader["Answer an email"], "Yes, on a card in its chat");
  assert.match(reader["Other changes"], /^No /);
  await work.getByText(`Access for ${long}`).waitFor();
  await fits(dialog, name);
  await shot(dialog, name);
  assert.match((await can("asks"))["Other changes"], /^Asks you each time/);
  const full = await can("full");
  assert.match(full["Other changes"], /^Yes, without asking .*still asks/);
  const keyed = await can("key");
  assert.match(keyed["Write a new email"], /^No, not with its model$/);
  assert.match(keyed["Read and search"], /^Only when you run it below/);
  // Whatever it may do otherwise.
  for (const rows of [none, reader, full, keyed])
    assert.equal(rows.Send, "Only you, with Send on the card");

  // “No access” would not be true, because a new email takes none.
  const access = work.getByLabel(/^Access for/);
  // Only the bot that is chosen, however many were looked at before.
  assert.equal(await access.count(), 1);
  assert.equal(await work.getByText(/^Email rules for/).count(), 1);
  assert.deepEqual(await access.locator("option").allInnerTexts(), [
    "Can’t read this mailbox",
    "Read only",
    "Ask before writes",
    "Full access to listed actions",
  ]);
  assert.deepEqual(
    await access
      .locator("option")
      .evaluateAll((els) => els.map((el) => el.value)),
    ["off", "read", "ask", "full"],
  );
  // It only looked, also at the rules for emails.
  const looked = new Set(["state", "mailRules"]);
  assert.deepEqual(new Set(await asked(page)), looked);
  // Full access is still a question first, and says what it doesn't cover.
  await can("asks");
  await access.selectOption("full");
  await work.getByText(/Emails still wait for you to press Send/).waitFor();
  assert.deepEqual(new Set(await asked(page)), looked);
  await work.getByRole("button", { name: "Cancel" }).click();
  await access.selectOption("read");
  await page.waitForFunction(() =>
    window.mock.calls.some((c) => c.body.op === "access"),
  );
  const change = await page.evaluate(
    () => window.mock.calls.find((c) => c.body.op === "access").body,
  );
  assert.deepEqual(change, {
    action: "apps",
    op: "access",
    id: "work",
    level: "read",
    revision: "asksask",
    generation: 1,
  });
  const terms = await rowsOf(
    dialog.getByRole("group", { name: "Data and cost" }),
  );
  assert.match(terms.Composio, /sign-in.*sends and gets back.*may retain/);
  assert.match(terms["Your bot"], /model and chat/);
  assert.match(terms.Cost, /counts toward your Composio plan/);
  assert.deepEqual(page.problems, []);
  assert.deepEqual(await page.evaluate(() => window.mock.unknown), []);
  await page.context().close();
}

// Everything someone should know is there before the first sign-in.
async function setup(browser, options, name) {
  const { page, dialog } = await open(browser, empty, "Gmail", options);
  await dialog.getByRole("button", { name: "Sign in with Composio" }).waitFor();
  const text = clean(await dialog.locator(".app-panel").innerText());
  assert.ok(
    text.indexOf("Data and cost") < text.indexOf("Sign in with Composio"),
  );
  for (const said of [
    "Your own Composio For You account.",
    "a personal key that can reach all your Composio projects.",
    "Only use this on your own device.",
  ])
    assert.ok(text.includes(said), said);
  assert.ok(!text.includes("Session management"), "the details stay folded");
  await dialog.getByText("Use a project key instead").click();
  const key = await rowsOf(dialog.locator("details .facts"));
  assert.deepEqual(key, {
    "Connected accounts": "Read only",
    "Session management": "Write only",
    "Session tool execution": "Write only",
    "Everything else": "Off",
  });
  await fits(dialog, name);
  await shot(dialog, name);
  assert.deepEqual(new Set(await asked(page)), new Set(["state"]));
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

// An app that isn't mail has no address to miss and no card to send from.
async function sheets(browser) {
  const { page, dialog } = await open(browser, connected, "Google Sheets", {});
  assert.equal(await dialog.locator(".mailbox").count(), 0);
  const can = async (who) => {
    await dialog
      .getByRole("combobox", { name: "Bot", exact: true })
      .selectOption(who);
    return rowsOf(dialog.getByRole("group", { name: /can do with Numbers$/ }));
  };
  assert.deepEqual(await can("long"), { Read: "No", "Make changes": "No" });
  const scout = await can("scout");
  assert.equal(scout.Read, "Yes");
  assert.match(scout["Make changes"], /^Yes, without asking/);
  assert.equal(
    await dialog.getByLabel(/^Access for/).evaluate((el) => el[0].text),
    "No access",
  );
  await page.context().close();
}

// Every way a connection can need the person, with what helps right there. The
// address and the bots of an account stay in sight.
async function troubles(browser, options, name) {
  const plain = (id, label, more) =>
    account(id, label, { app: "googlecalendar", ...more });
  const apps = {
    ...connected,
    accounts: [
      plain("less", "Less", { denied: ["GOOGLECALENDAR_CREATE_EVENT"] }),
      plain("busy", "Busy", {
        denied: ["GOOGLECALENDAR_CREATE_EVENT"],
        signing: true,
      }),
      plain("never", "Never", { active: false, stopped: true }),
      plain("over", "Over", { active: false, lapsed: true, stopped: true }),
      plain("fine", "Fine"),
    ],
    grants: [grant("asks", "ask", "less"), grant("scout", "read", "over")],
  };
  const { page, dialog } = await open(
    browser,
    apps,
    "Google Calendar",
    options,
  );
  const card = (legend) =>
    dialog.locator("fieldset", {
      has: page.locator("legend", { hasText: legend }),
    });
  const says = async (part) => clean(await part.innerText());
  const button = (part, name) =>
    part.getByRole("button", { name, exact: true });
  await dialog
    .getByText(/Posse can’t delete events, invite or notify guests/)
    .waitFor();
  const less = card("Less · Missing a permission");
  assert.match(
    await says(less.getByRole("alert")),
    /^Google Calendar didn’t allow: Add event without guests\. Sign in again.*What works now keeps working/,
  );
  // Access stays where it was, because the rest still works.
  assert.equal(await less.getByLabel(/^Access for/).count(), 1);
  const busy = card("Busy · Connected, new sign-in in your browser");
  await button(busy, "Open a new sign-in page").waitFor();
  const never = card("Never · Sign-in not finished");
  assert.match(await says(never), /cancelled, refused or ran out of time/);
  await button(never, "Start sign-in again").waitFor();
  const over = card("Over · Needs a new sign-in");
  assert.match(await says(over), /cancelled.*Scout keeps its access/);
  await button(over, "Sign in again").waitFor();
  const fine = card("Fine · Connected");
  assert.equal(await button(fine, "Sign in again").count(), 0);
  await fits(dialog, name);
  await shot(dialog, name);
  // Checking says what it found, and what it can't know.
  await page.evaluate(() => {
    window.mock.app = (body) => ({
      ...window.mock.apps,
      ...(body.op === "check" && { checked: body.id }),
    });
  });
  await button(fine, "Check connection").click();
  await fine
    .getByText(/this sign-in works\. Whether Google Calendar allows each/)
    .waitFor();
  await button(less, "Sign in again").click();
  await page.waitForFunction(() =>
    window.mock.calls.some((c) => c.body.op === "renew"),
  );
  assert.equal(
    await page.evaluate(
      () => window.mock.calls.find((c) => c.body.op === "renew").body.id,
    ),
    "less",
  );
  assert.deepEqual(page.problems, []);
  await page.context().close();
}
// Composio itself turned Posse away. Nothing has to be disconnected first, and
// only the same kind of sign-in is offered.
async function expired(browser, personal, name) {
  const { page, dialog } = await open(
    browser,
    { ...connected, expired: true, personal },
    "Gmail",
    { dark: !personal },
  );
  const part = dialog.locator("fieldset", {
    has: page.locator("legend", { hasText: "Composio needs a new sign-in" }),
  });
  assert.match(
    clean(await part.getByRole("alert").innerText()),
    /no connected app works\..*Your accounts, and what each bot may do, stay/,
  );
  const signIn = part.getByRole("button", { name: "Sign in with Composio" });
  assert.equal(await signIn.count(), personal ? 1 : 0);
  assert.equal(await part.getByPlaceholder("ak_…").count(), personal ? 0 : 1);
  if (!personal) assert.ok(await part.getByPlaceholder("ak_…").isVisible());
  // The accounts are still there.
  await dialog.locator("legend", { hasText: "Work · Connected" }).waitFor();
  await fits(dialog, name);
  await shot(dialog, name);
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

const browser = await chromium.launch();
try {
  await Promise.all([
    mailboxes(browser, { dark: true }, "mail-dark"),
    mailboxes(browser, { dark: false }, "mail-light"),
    mailboxes(browser, { width: 390, height: 760, still: true }, "mail-narrow"),
    setup(browser, { dark: false }, "setup-light"),
    setup(browser, { width: 390, height: 760, still: true }, "setup-narrow"),
    sheets(browser),
    troubles(browser, { dark: true }, "troubles-dark"),
    troubles(
      browser,
      { width: 390, height: 760, still: true, dark: false },
      "troubles-narrow",
    ),
    expired(browser, "Test", "expired-personal"),
    expired(browser, undefined, "expired-key"),
  ]);
  console.log(
    "Addresses, what each bot can do, permission values, terms, and connections that need the person passed, wide and narrow, light and dark",
  );
} finally {
  await browser.close();
}
