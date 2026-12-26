// Portless, after building with lab/integration/mac-wave-settings.patch applied.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, workspace, openPage } from "./mac-page.mjs";

function before() {
  const fallback = window.fetch;
  const m = window.mock;
  if (sessionStorage.second) m.roster.workspace = "second";
  else if (!localStorage["anybot.preferences.mock"])
    localStorage["anybot.preferences"] = JSON.stringify({ displayName: "Sky" });
  m.writes = [];
  m.memory = { main: "Keep dates", scout: "Use charts" };
  m.login = false;
  const state = {
    subscription: true,
    canLogin: true,
    claudeInstalled: true,
    claudeFound: true,
    claude: true,
    keys: { "api-key": {}, anthropic: {}, gemini: {} },
  };
  window.fetch = async (path, init) => {
    if (path === "/updates") {
      const input = JSON.parse(init.body);
      if (input.op === "check") m.checked = true;
      return Response.json({
        available: true,
        state: "current",
        auto: false,
        checked: m.checked ? 1 : undefined,
      });
    }
    if (!String(path).startsWith("/preferences?")) return fallback(path, init);
    const id = new URL(path, location.href).searchParams.get("conversation");
    const input = JSON.parse(init.body);
    const reply = (data) => Response.json(data);
    switch (input.op) {
      case "list":
        return reply({ memory: m.memory[id], identity_revision: 7, usage: [] });
      case "accounts":
        return reply(state);
      case "desktopLogin":
        if (input.enabled === undefined)
          return reply({ available: true, enabled: m.login });
        m.login = input.enabled;
        return reply({ available: true, enabled: m.login });
      case "memory":
        m.writes.push({ id, ...input });
        if (m.conflict) return replyError();
        m.memory[id] = input.value;
        return reply({});
      case "signout":
      case "signin":
        m.writes.push(input);
        state.subscription = input.op === "signin";
        return reply({});
      default:
        return fallback(path, init);
    }
  };
  function replyError() {
    return Response.json({}, { status: 409 });
  }
}
const browser = await chromium.launch({ headless: true });
try {
  for (const dark of [true, false]) {
    const page = await openPage(
      browser,
      workspace([bot("main", "North"), bot("scout", "South")]),
      { dark, before },
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const item = (name) => page.getByRole("menuitem", { name, exact: true });
    const writes = () => page.evaluate(() => window.mock.writes);
    await page.locator(".account-link").getByText("Sky").waitFor();
    await page.locator(".account-link").click();
    await item("More").click();
    await item("Personalization").click();
    const memory = page.getByLabel("Memory for North");
    await memory.waitFor();
    assert.equal(await memory.inputValue(), "Keep dates");
    await page.getByLabel("Reply language").selectOption("French");
    await page.getByText("Import memory", { exact: true }).click();
    await page.getByLabel("Choose memory file").setInputFiles({
      name: "notes.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Keep dates\r\nUse metric\nUse metric\nIgnore me"),
    });
    await click("Review notes");
    await page.getByLabel("Use metric").check();
    assert.deepEqual(await writes(), []);
    await page.evaluate(() => (window.mock.conflict = true));
    await click("Save memory");
    await page.getByText(/changed or is busy/).waitFor();
    await page.evaluate(() => (window.mock.conflict = false));
    await click("Save memory");
    await page.getByText("Memory saved for North.").waitFor();
    assert.deepEqual((await writes()).at(-1), {
      id: "main",
      op: "memory",
      revision: 7,
      value: "Keep dates\nReply language · French\nUse metric",
    });
    await memory.fill("a".repeat(2001));
    assert(await button("Save memory").isDisabled());
    await page.getByLabel("Personalize for").selectOption("scout");
    await page.getByLabel("Memory for South").waitFor();
    assert.equal(
      await page.getByLabel("Memory for South").inputValue(),
      "Use charts",
    );
    await click("Back to General");
    const startup = page.getByRole("switch", {
      name: "Open Posse when I log in",
    });
    await startup.click();
    await page.locator("[role=switch][aria-checked=true]").first().waitFor();
    assert(await page.evaluate(() => window.mock.login));
    await page.getByLabel("Your name").fill("Rain");
    await click("Accounts");
    const chat = page.getByRole("group", { name: "ChatGPT" });
    await chat.getByText("Switch account").click();
    await chat.getByText("Cancel", { exact: true }).click();
    assert.equal((await writes()).length, 2);
    await chat.getByText("Switch account").click();
    await click("Disconnect and sign in");
    await page.waitForFunction(() => window.mock.writes.length === 4);
    assert.deepEqual((await writes()).slice(2), [
      { op: "signout", provider: "chatgpt" },
      { op: "signin", provider: "chatgpt" },
    ]);
    const claude = page.getByRole("group", { name: "Claude", exact: true });
    await claude.getByText("Switch account").click();
    await click("Continue to Claude");
    await page.waitForFunction(() => window.mock.writes.length === 5);
    assert.deepEqual((await writes()).at(-1), {
      op: "signin",
      provider: "claude",
      another: true,
    });
    await click("General");
    await click("Shortcuts");
    await page.getByText("Choose a model").waitFor();
    await click("Back to General");
    await click("Devices");
    await page.getByText("Paired devices", { exact: true }).waitFor();
    await click("Computer");
    await page
      .getByRole("switch", { name: "Show live computer previews" })
      .waitFor();
    await click("Usage");
    assert.equal(await page.getByLabel("Usage scope").inputValue(), "all");
    await click("About");
    await page.getByText(/^Version /).waitFor();
    await click("Check now");
    await page.getByText("You have the newest version.").waitFor();
    await page
      .getByPlaceholder("Search settings")
      .pressSequentially("language");
    await page.locator(".preferences nav").getByText("Personalization").click();
    await memory.waitFor();
    await page.evaluate(() => {
      sessionStorage.second = "yes";
    });
    await page
      .getByRole("button", { name: "Close", exact: true })
      .first()
      .click();
    await page.reload();
    await page.locator(".account-link").getByText("You").waitFor();
    await page.locator(".account-link").click();
    await item("Settings").click();
    assert.equal(await page.getByLabel("Your name").inputValue(), "");
    await page.getByLabel("Your name").fill("Snow");
    await page.evaluate(() => sessionStorage.removeItem("second"));
    await page.reload();
    await page.locator(".account-link").getByText("Rain").waitFor();
    assert.equal(
      await page.evaluate(
        () => JSON.parse(localStorage["anybot.preferences.second"]).displayName,
      ),
      "Snow",
    );
    assert.equal(
      await page.evaluate(
        () => JSON.parse(localStorage["anybot.preferences.mock"]).displayName,
      ),
      "Rain",
    );
    assert.deepEqual(page.problems, []);
    await page.context().close();
  }
  console.log("Settings passed in light and dark");
} finally {
  await browser.close();
}
