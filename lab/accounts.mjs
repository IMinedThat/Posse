import assert from "node:assert/strict";
import { bot } from "./engine.mjs";

// Test workspaces never look at the person's accounts, so what those would
// answer is filled in here. Everything else is the real thing.
export async function accounts({ page, click, request }) {
  const out = process.env.FLOW_OUT;
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: `.lab/${out}/accounts-${name}.png` });
  };
  const state = {
    canLogin: true,
    subscription: true,
    claudeInstalled: true,
    claudeFound: true,
    claudePlan: "Pro",
  };
  const lists = {
    chatgpt: [
      {
        id: "gpt-6.2-sol",
        about: "Best for everyday questions",
        efforts: ["low", "medium", "high"],
        usual: "medium",
      },
      { id: "gpt-5.5" },
    ],
    claude: [
      {
        id: "claude-opus-5-6",
        name: "Claude Opus 5.6",
        about: "For complex work and everyday tasks",
        efforts: ["low", "medium", "high", "xhigh", "max"],
      },
      { id: "claude-haiku-5-5", about: "Fastest for quick answers" },
      { id: "claude-opus-5-5", older: true },
      { id: "claude-opus-5", older: true },
    ],
    "api-key": [{ id: "gpt-6.2-mini" }],
  };
  const asked = [];
  let refuse;
  await page.route("**/preferences?*", async (route) => {
    const input = route.request().postDataJSON();
    const { op, provider } = input;
    if (op === "discover") {
      if (refuse)
        return route.fulfill({ status: 502, json: { catalog: refuse } });
      return route.fulfill({ json: { models: lists[provider] } });
    }
    if (op === "signin" || op === "signout") {
      asked.push([op, provider, input.another === true]);
      if (provider === "claude" && !input.another)
        state.claude = op === "signin";
      if (input.another) state.claudeSigning = true;
      if (provider === "chatgpt") state.signing = true;
      return route.fulfill({ status: 202, json: {} });
    }
    if (op !== "accounts") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ json: { ...(await response.json()), ...state } });
  });
  const connections = [];
  await page.route("**/connection?*", (route) => {
    connections.push(route.request().postDataJSON());
    return route.fulfill({ status: refuse ? 409 : 200, json: {} });
  });

  // The menu opens from the message box and shows what answers now.
  const chip = page.getByRole("button", {
    name: "Review model and connection",
  });
  const menu = page.getByRole("dialog", { name: "Choose a model" });
  const tab = (name) => menu.getByRole("tab", { name, exact: true });
  const option = (name) => menu.getByRole("option", { name });
  await chip.click();
  await menu.waitFor();
  assert.equal(await tab("Local AI").getAttribute("aria-selected"), "true");
  assert.equal(
    await menu.locator('[data-model="auto"]').getAttribute("aria-selected"),
    "true",
  );
  await shot("mac");
  await tab("ChatGPT").click();
  await option(/GPT-6.2 Sol/).waitFor();
  await shot("chatgpt");
  // Claude Code was signed in before. Posse asks before using that.
  await tab("Claude").click();
  await menu.getByText(/already signed in, on a Pro plan/).waitFor();
  assert.equal(await menu.getByRole("option").count(), 0);
  await shot("claude-ask");
  await menu.getByRole("button", { name: "Use this account" }).click();
  // Models carry their version, whoever names them.
  await option(/Claude Opus 5\.6/).waitFor();
  await option(/Claude Haiku 5\.5/).waitFor();
  assert.deepEqual(asked, [["signin", "claude", false]]);
  // Older versions wait until someone asks for them.
  assert.equal(await menu.getByRole("option").count(), 2);
  await shot("claude");
  await menu.getByRole("button", { name: "Show 2 older" }).click();
  await option(/Claude Opus 5$/).waitFor();
  // A star keeps a model on top, and it is still there next time.
  await menu.getByRole("option", { name: /Claude Haiku 5\.5/ }).hover();
  await menu
    .getByRole("button", { name: "Add to favorites, Claude Haiku 5.5" })
    .click();
  await tab("Favorites").click();
  assert.equal(await menu.getByRole("option").count(), 1);
  await shot("favorites");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  // Closing by a click outside must not open it again at once.
  await page.waitForTimeout(300);
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await menu.waitFor();
  await tab("Favorites").click();
  await option(/Claude Haiku 5\.5/).waitFor();
  // One the service doesn't list anymore can be had by its full name.
  await menu.getByLabel("Search models").fill("claude-opus-4-1");
  await option("Opus 4.1").waitFor();
  await menu.getByText(/Claude plan/).waitFor();
  await shot("by-name");
  // Search looks through every connected account. Arrows and Enter choose.
  const search = menu.getByLabel("Search models");
  await search.fill("claude");
  await page.waitForFunction(
    () => document.querySelectorAll("#model-list [role=option]").length === 4,
  );
  await search.press("ArrowDown");
  await shot("search");
  refuse = "limited";
  await search.press("Enter");
  await menu
    .getByRole("alert")
    .getByText(/Couldn’t switch/)
    .waitFor();
  refuse = undefined;
  await search.press("Enter");
  await menu.waitFor({ state: "hidden" });
  assert.equal(connections.at(-1).connection, "claude");
  assert.equal(connections.at(-1).remote, "claude-haiku-5-5");
  await page.waitForFunction(() =>
    document.activeElement?.classList.contains("model-chip"),
  );
  // Pressing the button again closes it, and so does Escape.
  await page.waitForTimeout(300);
  await chip.click();
  await menu.waitFor();
  await chip.click();
  await menu.waitFor({ state: "hidden" });
  await page.waitForTimeout(300);
  await page.locator(".runs-on").click();
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  console.log("The model menu shows versions, searches, asks and switches");

  // This Mac's models, for real.
  await page.waitForTimeout(300);
  await chip.click();
  await menu.locator('[data-model="qwen-0.5b"]').click();
  await menu.waitFor({ state: "hidden" });
  await chip.getByText("Qwen 2.5 0.5B").waitFor();
  assert.equal((await bot(request, "main")).auto_model, false);
  await page.waitForTimeout(300);
  await chip.click();
  await menu.locator('[data-model="auto"]').click();
  await chip.getByText("Qwen 2.5", { exact: true }).waitFor();
  console.log("Switching between this Mac's models takes one press");

  // Everything a person can connect is on one page.
  const speech = { connected: false, asked: [] };
  await page.route("**/speech", async (route) => {
    const input = route.request().postDataJSON();
    speech.asked.push(input);
    if (input.op === "list")
      return route.fulfill({
        json: {
          mac: [
            { id: "mac.Ava", name: "Ava", note: "Premium" },
            { id: "mac.Tom", name: "Tom" },
          ],
          services: [
            {
              id: "elevenlabs",
              name: "ElevenLabs",
              connected: speech.connected,
            },
            { id: "google", name: "Google Gemini", connected: false },
          ],
        },
      });
    if (input.op === "connect" && !input.key.startsWith("right"))
      return route.fulfill({ status: 502, json: { reason: "access" } });
    if (input.op === "connect") speech.connected = true;
    if (input.op === "disconnect") speech.connected = false;
    if (input.op === "say")
      return route.fulfill({ status: 502, json: { reason: "limited" } });
    await route.fulfill({
      json: {
        voices: [
          { id: "a1", name: "Sarah", note: "Mature, Reassuring" },
          { id: "b2", name: "Roger", note: "Laid-Back, Casual" },
        ],
      },
    });
  });
  await page.waitForTimeout(300);
  await chip.click();
  await menu.getByRole("button", { name: "Add account" }).click();
  const page1 = page.locator(".accounts");
  const row = (name) => page1.getByRole("group", { name, exact: true });
  await row("Claude").getByText("Connected", { exact: true }).waitFor();
  await row("ElevenLabs").waitFor();
  await shot("page");
  await row("Claude").getByRole("button", { name: "Disconnect" }).click();
  await row("Claude")
    .getByRole("button", { name: "Use this account" })
    .waitFor();
  await row("Claude")
    .getByRole("button", { name: "Use another account" })
    .click();
  await row("Claude")
    .getByText(/Finish on Anthropic’s page/)
    .waitFor();
  assert.deepEqual(asked.slice(1), [
    ["signout", "claude", false],
    ["signin", "claude", true],
  ]);
  // A key that a service turns down isn't kept. A good one is for every bot.
  const openai = row("OpenAI API");
  await openai.getByRole("button", { name: "Add key" }).click();
  const key = openai.getByLabel("OpenAI API key");
  await key.fill("sk-ant-not-an-openai-key");
  await openai.getByText(/OpenAI keys start with/).waitFor();
  const connect = openai.getByRole("button", { name: "Connect OpenAI" });
  assert.ok(await connect.isDisabled());
  await shot("key");
  const secret = openai.getByLabel("Passphrase");
  if (await secret.count()) await secret.fill("disposable fixture");
  await key.fill("sk-disposable-fixture-key");
  refuse = "access";
  await connect.click();
  await openai.getByText(/That key wasn’t accepted/).waitFor();
  refuse = undefined;
  const keys = async (name) =>
    (
      await (
        await request("/preferences?conversation=" + name, { op: "accounts" })
      ).json()
    ).keys["api-key"];
  assert.equal((await keys("main")).stored, false);
  if (await secret.count()) await secret.fill("disposable fixture");
  await key.fill("sk-disposable-fixture-key");
  await connect.click();
  await openai.getByText("Connected", { exact: true }).waitFor();
  for (const name of ["main", "scout"])
    assert.deepEqual(await keys(name), {
      own: false,
      stored: true,
      unlocked: true,
    });
  const eleven = row("ElevenLabs");
  await eleven.getByRole("button", { name: "Add key" }).click();
  await eleven.getByLabel("ElevenLabs API key").fill("wrong_key-0123456789");
  await eleven.getByRole("button", { name: "Connect ElevenLabs" }).click();
  await eleven.getByText(/That key wasn’t accepted/).waitFor();
  await shot("elevenlabs");
  await eleven.getByLabel("ElevenLabs API key").fill("right_key-0123456789");
  await eleven.getByRole("button", { name: "Connect ElevenLabs" }).click();
  await eleven.getByText("Connected", { exact: true }).waitFor();
  await click("Close");
  // The new key shows up in the menu by itself.
  await chip.click();
  await tab("OpenAI API").click();
  await option(/GPT-6.2 Mini/).waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  console.log("Accounts connect, refuse a bad key and work for every bot");

  // A voice is chosen by ear, on the bot's own page.
  await click("Bot settings");
  await shot("bot");
  await page.locator('[data-page="Speaking voice"]').click();
  const from = page.getByRole("radiogroup", { name: "Voice from" });
  await from.getByRole("radio", { name: "This Mac" }).waitFor();
  await shot("voice-mac");
  await from.getByRole("radio", { name: "Google Gemini" }).click();
  await page.getByLabel("Google Gemini API key").waitFor();
  await shot("voice-key");
  await from.getByRole("radio", { name: "ElevenLabs" }).click();
  const voices = page.getByRole("radiogroup", { name: "Voice for this bot" });
  const sarah = voices.getByRole("radio", { name: /Sarah/ });
  await sarah.waitFor();
  // Connecting alone changes nothing. A voice has to be chosen.
  assert.equal(await voices.locator('[aria-checked="true"]').count(), 0);
  await sarah.click();
  assert.equal(
    await page.evaluate(() => localStorage["voice.main"]),
    "elevenlabs:a1",
  );
  await voices.getByRole("button", { name: "Play a sample of Roger" }).click();
  await page.getByText(/reached your limit, so this is your Mac/).waitFor();
  await shot("voice-elevenlabs");
  assert.ok(
    speech.asked.every((x) => x.op === "connect" || !("key" in x)),
    "a key is only sent once",
  );
  await click("Go back");
  await page.getByRole("button", { name: "Voice, ElevenLabs" }).waitFor();
  // Every other choice opens Posse's own menu, not the system's.
  await click("Close");
  await click("Settings");
  await page.locator('[data-page="Chats"]').click();
  const size = page.locator(".preference-page select").first();
  assert.equal(
    await size.evaluate((el) => getComputedStyle(el).appearance),
    "base-select",
  );
  await size.click();
  await shot("select");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await size.inputValue(), "Large");
  console.log("Voices, their key and the menus passed");
}
