// From a new Posse to the first reply, in the whole window: connecting ChatGPT
// or Claude, what happens when that goes wrong, the main bot and the first
// message. Everything is made up, no port is used and no window shows.
//   npm run build && node --import tsx lab/onboarding.mjs
// ONLY=chatgpt,claude runs some parts. SETUP_SHOTS=<folder> also takes pictures.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const shots = process.env.SETUP_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const picture = async (page, name) => {
  if (!shots) return;
  await page.waitForTimeout(260);
  await page.screenshot({ path: `${shots}/${name}.png` });
};
// A workspace nobody has used, or one from before with chats in it.
const fresh = (more = {}) => {
  const state = workspace([
    bot("main", "Chief of Staff", {
      auth: "none",
      remote_model: null,
      preview: "",
      created: null,
      ...more,
    }),
  ]);
  state.roster.welcome = true;
  return state;
};
// Runs in the page: the accounts, and a worker that moves bots onto a plan.
function before() {
  // The address of these checks isn't one a browser calls secure.
  crypto.randomUUID ??= () =>
    "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
      (
        c ^
        (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))
      ).toString(16),
    );
  if (mock.remote) sessionStorage.webOwner = "1";
  const fallback = window.fetch;
  const known = (window.known = {
    subscription: false,
    signing: false,
    chatgptNote: "",
    claude: false,
    claudeInstalled: true,
    claudeFound: false,
    claudeSigning: false,
    claudeFailed: false,
    canLogin: true,
    remembers: true,
    keys: {
      "api-key": {},
      anthropic: {},
      gemini: {},
      grok: {},
      openrouter: {},
      zen: {},
    },
    // The models can't be read right now, or not with this account.
    models: true,
    catalog: "unavailable",
    did: [],
    opened: [],
    made: 0,
    // Answers that get lost on the way back.
    drop: [],
    ...JSON.parse(sessionStorage.getItem("known") ?? "{}"),
  });
  // What the controller remembers outlives a reload of the window.
  addEventListener("pagehide", () =>
    sessionStorage.setItem(
      "known",
      JSON.stringify({ ...known, roster: mock.roster }),
    ),
  );
  if (known.roster) mock.roster = known.roster;
  let seq = 100;
  const adopt = () => {
    const plan = known.subscription ? "chatgpt" : known.claude ? "claude" : "";
    if (!plan || !known.models) return;
    for (const b of mock.roster.bots) {
      if (b.auth !== "none") continue;
      b.auth = plan;
      b.remote_model = plan === "claude" ? "claude-opus-5-6" : "gpt-6.2-sol";
      mock.push(b.id, [
        {
          seq: ++seq,
          kind: "engine",
          run: "",
          value: JSON.stringify({
            engine: "codex",
            auth: plan,
            remote: b.remote_model,
            generation: 1,
          }),
          options: [],
        },
      ]);
    }
  };
  const say = (bot, run, rows) =>
    mock.push(
      bot,
      rows.map(([kind, value]) => ({
        seq: ++seq,
        run,
        kind,
        value,
        created: "2026-12-26T09:00:00Z",
      })),
    );
  window.fetch = async (path, init) => {
    const url = new URL(path, location.href);
    const chat = url.searchParams.get("conversation");
    let input = {};
    try {
      input = JSON.parse(init.body);
    } catch {}
    if (mock.down || url.pathname === "/events") return fallback(path, init);
    const answer = (value = {}, status = 200) => {
      if (known.drop.includes(input.op)) {
        known.drop = known.drop.filter((x) => x !== input.op);
        throw TypeError("Load failed");
      }
      return Response.json(value, { status });
    };
    if (input.op) known.did.push(input.op + ":" + (input.provider ?? ""));
    if (url.pathname === "/open") {
      known.opened.push(input.url);
      return answer();
    }
    if (url.pathname === "/connection") {
      if (known.failSwitch) return answer({}, 409);
      const b = mock.roster.bots.find((b) => b.id === chat);
      b.auth = input.connection;
      b.remote_model = input.remote;
      mock.push(chat, [
        {
          seq: ++seq,
          kind: "engine",
          run: "",
          options: [],
          value: JSON.stringify({
            engine: "codex",
            auth: b.auth,
            remote: b.remote_model,
            generation: 2,
          }),
        },
      ]);
      return answer();
    }
    if (url.pathname === "/preferences") {
      if (input.op === "store" || input.op === "forget") {
        const saved = input.op === "store";
        known.keys[input.provider] = {
          stored: saved,
          unlocked: saved,
          own: false,
        };
        return answer();
      }
      const claude = input.provider === "claude";
      if (input.op === "accounts") {
        adopt();
        return answer(known);
      }
      if (input.op === "signin") {
        if (known.refuse) return answer({}, 503);
        if (claude && known.claudeFound && !input.another) known.claude = true;
        else known[claude ? "claudeSigning" : "signing"] = true;
        known.chatgptNote = "";
        return answer();
      }
      if (input.op === "cancelSignin") {
        known.signing = known.claudeSigning = false;
        return answer();
      }
      if (input.op === "discover")
        return known.models
          ? answer({ models: [{ id: known.model ?? "gpt-6.2-sol" }] })
          : answer({ catalog: known.catalog }, 502);
    }
    if (url.pathname === "/identity") {
      const b = mock.roster.bots.find((x) => x.id === chat);
      b.name = input.identity.name;
      say(chat, "", [["identity", JSON.stringify({ ...b, instructions: "" })]]);
      return answer({}, 202);
    }
    if (url.pathname === "/bots" && input.op === "welcomed") {
      mock.roster = { ...mock.roster, welcome: false };
      return answer(mock.roster);
    }
    if (url.pathname === "/bots" && input.op === "hello") {
      say(chat, "hello", [
        ["user", ""],
        ["spoken", "hello"],
        ["text", "Hey! What are we working on?"],
        ["done", "completed"],
      ]);
      return answer({}, 202);
    }
    if (url.pathname === "/bots" && input.op === "create") {
      const { bots } = mock.roster;
      if (!bots.some((b) => b.id === input.key)) {
        if (bots.some((b) => b.name === input.name)) return answer({}, 422);
        known.made++;
        mock.roster = {
          ...mock.roster,
          bots: [
            ...bots,
            { ...bots[0], id: input.key, name: input.name, created: null },
          ],
        };
      }
      return answer({ id: input.key, ...mock.roster }, 201);
    }
    if (url.pathname === "/send") {
      known.sent = [...(known.sent ?? []), input.text];
      say(chat, input.id, [
        ["user", input.text],
        ["text", "Happy to. What is already fixed today?"],
        ["done", "completed"],
      ]);
      return answer({}, 202);
    }
    return fallback(path, init);
  };
}
const browser = await chromium.launch();
const open = async (options = {}, state = fresh()) => {
  const page = await openPage(browser, state, {
    still: true,
    ...options,
    before: options.known
      ? `(${before})();Object.assign(known, sessionStorage.getItem("known") ? {} : ${JSON.stringify(options.known)})`
      : before,
  });
  if (
    state.roster.welcome &&
    !state.roster.bots.some((b) => b.created) &&
    !options.atHost &&
    !options.remote
  ) {
    await title(page, "Where should Posse run?");
    await fits(page, "Host");
    await picture(
      page,
      `host-${options.width ?? "default"}-${options.dark === false ? "light" : "dark"}`,
    );
    await button(page, "This Mac Recommended").click();
  }
  return page;
};
const setup = (page) => page.getByRole("region", { name: "Set up Posse" });
const button = (page, name) =>
  setup(page).getByRole("button", { name, exact: true });
const title = (page, name) =>
  setup(page).getByRole("heading", { name, exact: true }).waitFor();
const now = (page, change) =>
  page.evaluate((x) => void Object.assign(known, x), change);
const box = (page) => page.locator(".composer textarea");
const focused = (page) =>
  page.evaluate(() => document.activeElement.textContent.trim());
const sent = (page) => page.evaluate(() => known.sent ?? []);
const fits = async (page, what) => {
  const size = await page.evaluate(() => {
    const el = document.querySelector(".setup");
    const go = el.querySelector("[data-next]")?.getBoundingClientRect();
    return {
      wide: Math.max(
        el.scrollWidth - el.clientWidth,
        document.documentElement.scrollWidth - innerWidth,
      ),
      top: el.querySelector(".setup-page").getBoundingClientRect().top,
      go: go && [go.left >= 0, go.right <= innerWidth, go.height >= 44],
    };
  });
  assert.ok(size.wide <= 0, "nothing is cut off sideways, " + what);
  assert.ok(size.top >= 0, "its top can be reached, " + what);
  assert.ok(!size.go || size.go.every(Boolean), "the button fits, " + what);
};

const parts = {
  async hosts() {
    const page = await open({ atHost: true });
    await title(page, "Where should Posse run?");
    assert.ok(await button(page, "Posse Cloud Coming soon").isDisabled());
    await button(page, "Another computer or server").click();
    await title(page, "Connect to your server");
    await page.reload();
    await title(page, "Connect to your server");
    assert.deepEqual(
      await page.evaluate(() =>
        known.did.filter((op) => op.startsWith("accounts:")),
      ),
      [],
    );
    await page.keyboard.press("Escape");
    await title(page, "Where should Posse run?");
    const server = await open({ remote: true }, { ...fresh(), remote: true });
    await title(server, "Choose your AI");
    assert.equal(await button(server, "Back").count(), 0);
    assert.equal(await button(server, "Continue with ChatGPT").count(), 0);
    await server.close();
    return page;
  },
  async providers() {
    const page = await open({
      width: 320,
      height: 480,
      known: { models: false, catalog: "access", model: "vendor/example:free" },
    });
    await button(page, "OpenRouter").click();
    await fits(page, "Key form");
    await setup(page).getByLabel("OpenRouter API key").fill("never-keep-this");
    await page.reload();
    await title(page, "OpenRouter");
    assert.equal(
      await setup(page).getByLabel("OpenRouter API key").inputValue(),
      "",
    );
    const key = setup(page).getByLabel("OpenRouter API key");
    await key.fill("sk-or-v1-" + "x".repeat(36));
    await button(page, "Connect OpenRouter").click();
    await setup(page)
      .getByText(/key wasn’t accepted/)
      .waitFor();
    await now(page, { models: true, failSwitch: true });
    await key.fill("sk-or-v1-" + "x".repeat(36));
    await button(page, "Connect OpenRouter").click();
    await button(page, "Use this model").click();
    await setup(page)
      .getByText(/Couldn’t select/)
      .waitFor();
    await now(page, { failSwitch: false });
    await button(page, "Use this model").click();
    await title(page, "Meet your first bot");
    await button(page, "Back").click();
    await now(page, { models: false });
    await button(page, "Ollama").click();
    await button(page, "Try again").waitFor();
    await now(page, { models: true, model: "example:7b" });
    await button(page, "Try again").click();
    await button(page, "Use this model").click();
    await title(page, "Meet your first bot");
    await setup(page)
      .getByText(/example:7b/)
      .waitFor();
    await button(page, "Start chatting").click();
    await setup(page).waitFor({ state: "detached" });
    assert.deepEqual(await sent(page), []);
    assert.ok(!(await page.evaluate(() => known.did)).includes("hello:"));
    return page;
  },
  // The whole way with the keyboard: Return, sign in, Return, Return.
  async chatgpt() {
    const page = await open();
    await title(page, "Choose your AI");
    assert.equal(await focused(page), "Continue with ChatGPT");
    assert.equal(await setup(page).locator(".setup-note").textContent(), "");
    await picture(page, "1-choose");
    // The rest of the window waits, also for its shortcuts.
    assert.equal(
      await page.evaluate(
        () =>
          [...document.querySelector("main").children].filter(
            (el) => !el.inert && !el.matches(".setup"),
          ).length,
      ),
      0,
    );
    await page.keyboard.press("Control+k");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.keyboard.press("Escape");
    await title(page, "Where should Posse run?");
    await page.keyboard.press("Enter");
    await title(page, "Choose your AI");
    await page.keyboard.press("Enter");
    await title(page, "Finish in your browser");
    await setup(page)
      .getByText(/OpenAI’s page is open/)
      .waitFor();
    await picture(page, "2-waiting");
    await now(page, { signing: false, subscription: true, models: false });
    await title(page, "ChatGPT is connected");
    await picture(page, "3-starting");
    await now(page, { models: true });
    await title(page, "Meet your first bot");
    await setup(page)
      .getByText(/GPT-6.2 Sol on your ChatGPT plan/)
      .waitFor();
    assert.equal(await focused(page), "Start chatting");
    await picture(page, "4-meet");
    assert.deepEqual(await sent(page), []);
    await page.keyboard.press("Enter");
    await setup(page).waitFor({ state: "detached" });

    // The bot says hello, and the request waits for a press on Send.
    await page.getByText("Hey! What are we working on?").first().waitFor();
    const wanted = await box(page).inputValue();
    assert.match(wanted, /^Help me plan my day\./);
    assert.ok(
      await box(page).evaluate((el) => el === document.activeElement),
      "the cursor is in the message box",
    );
    assert.deepEqual(await sent(page), []);
    assert.equal(await page.locator("[inert]").count(), 0);
    await picture(page, "5-chat");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page
      .locator(".turn .reply")
      .getByText("Happy to. What is already fixed today?")
      .waitFor();
    await picture(page, "6-reply");
    assert.deepEqual(await sent(page), [wanted]);
    assert.equal(await box(page).inputValue(), "");
    const did = await page.evaluate(() => known.did);
    assert.equal(did.filter((x) => x === "signin:chatgpt").length, 1);
    assert.equal(did.filter((x) => x === "hello:").length, 1);
    assert.equal(await page.evaluate(() => mock.roster.bots.length), 1);
    // It is over for good.
    await page.reload();
    await box(page).waitFor();
    await page.waitForTimeout(200);
    assert.equal(await setup(page).count(), 0);
    assert.equal(
      await page.evaluate(() => localStorage.getItem("posse.setup.mock")),
      null,
    );
    return page;
  },

  // Claude says what goes along before anything happens.
  async claude() {
    const page = await open({
      dark: false,
      known: { claudeInstalled: false },
    });
    await title(page, "Choose your AI");
    await picture(page, "claude-1-light");
    await button(page, "Continue with Claude").click();
    await title(page, "First, get Claude Code");
    await picture(page, "claude-2-missing");
    await button(page, "Get Claude Code").click();
    assert.deepEqual(await page.evaluate(() => known.opened), [
      "https://claude.com/code",
    ]);
    // It is noticed without a press, and so is a sign-in it already has.
    await now(page, { claudeInstalled: true });
    await title(page, "Sign in to Claude");
    await setup(page)
      .getByText(/Claude Code adds your account’s email address/)
      .waitFor();
    assert.equal(await focused(page), "Sign in with Claude");
    // Escape goes back one step and never further.
    await page.keyboard.press("Escape");
    await title(page, "Choose your AI");
    await button(page, "Continue with Claude").click();
    await button(page, "Sign in with Claude").click();
    await title(page, "Finish in your browser");
    assert.equal(await button(page, "Open the page again").count(), 0);
    await now(page, { claudeSigning: false, claudeFailed: true });
    await title(page, "Sign in to Claude");
    await setup(page)
      .getByText(/Claude sign-in didn’t finish/)
      .waitFor();
    await picture(page, "claude-3-failed");
    await now(page, {
      claudeFailed: false,
      claudeFound: true,
      claudePlan: "Pro",
    });
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await title(page, "Use the Claude account on this Mac?");
    assert.equal(
      await page.evaluate(() => known.claude),
      false,
      "not a yes yet",
    );
    assert.equal(await setup(page).locator(".setup-note").textContent(), "");
    await picture(page, "claude-4-found");
    await button(page, "Use this account").click();
    await title(page, "Meet your first bot");
    await setup(page)
      .getByText(/Opus 5\.6 on your Claude plan/)
      .waitFor();
    await picture(page, "claude-5-meet");
    return page;
  },

  // Everything that can go wrong on the way says so, and leads on.
  async trouble() {
    const page = await open();
    const go = button(page, "Continue with ChatGPT");
    await title(page, "Choose your AI");
    await page.context().setOffline(true);
    await setup(page)
      .getByText(/^You’re offline/)
      .waitFor();
    await picture(page, "trouble-offline");
    await page.context().setOffline(false);
    await setup(page)
      .getByText(/^You’re offline/)
      .waitFor({ state: "hidden" });
    // The browser doesn't open.
    await now(page, { refuse: true });
    await go.click();
    await setup(page)
      .getByText("The sign-in page didn’t open. Try again.")
      .waitFor();
    await now(page, { refuse: false });
    // Cancelled here.
    await go.click();
    await button(page, "Cancel").click();
    await title(page, "Choose your AI");
    assert.equal(await setup(page).locator(".setup-note").textContent(), "");
    assert.ok(
      (await page.evaluate(() => known.did)).includes("cancelSignin:chatgpt"),
    );
    // Cancelled on OpenAI's page.
    await go.click();
    await title(page, "Finish in your browser");
    await now(page, {
      signing: false,
      chatgptNote: "That sign-in was cancelled. You can try again.",
    });
    await setup(page).getByText("That sign-in was cancelled.").waitFor();
    // Too late: nobody came back from the page.
    await go.click();
    await title(page, "Finish in your browser");
    await now(page, { signing: false });
    await setup(page)
      .getByText(/ChatGPT sign-in didn’t finish/)
      .waitFor();
    // Another page, when the first one was closed.
    await go.click();
    await button(page, "Open the page again").click();
    await page.waitForFunction(
      () => known.did.filter((x) => x === "signin:chatgpt").length === 6,
    );
    // Posse itself is gone for a while.
    await page.evaluate(() => void (mock.down = true));
    await setup(page)
      .getByText(/^Posse isn’t answering/)
      .waitFor();
    await title(page, "Finish in your browser");
    await page.evaluate(() => void (mock.down = false));
    await setup(page)
      .getByText(/^Posse isn’t answering/)
      .waitFor({ state: "hidden" });
    // Connected, but there are no models to answer with.
    // The reason comes after four seconds, counted from when Posse noticed.
    await now(page, { signing: false, subscription: true, models: false });
    await setup(page)
      .getByText(/can’t reach ChatGPT right now/)
      .waitFor({ timeout: 15000 });
    assert.equal(await focused(page), "Try again");
    await picture(page, "trouble-models");
    // The plan doesn't allow it, so another one is wanted.
    await now(page, { catalog: "access" });
    await button(page, "Try again").click();
    await button(page, "Sign in again").waitFor();
    await button(page, "Use something else").click();
    await title(page, "Choose your AI");
    await now(page, { claudeFound: true });
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await button(page, "Continue with Claude").click();
    await now(page, { subscription: false, models: true });
    await button(page, "Use this account").click();
    await title(page, "Meet your first bot");
    return page;
  },

  // Closing the window at any point comes back to the same place.
  async resume() {
    const page = await open();
    await button(page, "Continue with ChatGPT").click();
    await title(page, "Finish in your browser");
    // It is finished in the browser while the window is closed.
    await page.reload();
    await title(page, "Finish in your browser");
    await now(page, { signing: false, subscription: true });
    await title(page, "Meet your first bot");
    const name = setup(page).getByLabel("Name"),
      request = setup(page).getByLabel("What should it help with first?");
    await name.fill("Juniper");
    await request.fill("Draft a packing list for Lisbon");
    await page.reload();
    await title(page, "Meet your first bot");
    assert.equal(await name.inputValue(), "Juniper");
    assert.equal(await request.inputValue(), "Draft a packing list for Lisbon");
    // The answer to the last step is lost. A second press finishes it.
    await now(page, { drop: ["welcomed"] });
    await request.evaluate((el) => el.setSelectionRange(99, 99));
    await request.press("Shift+Enter");
    assert.match(await request.inputValue(), /\n$/);
    await request.press("Enter");
    await setup(page)
      .getByText(/Nothing is lost/)
      .waitFor();
    await button(page, "Start chatting").click();
    await setup(page).waitFor({ state: "detached" });
    assert.equal(
      await box(page).inputValue(),
      "Draft a packing list for Lisbon",
    );
    await page.locator(".chief").getByText("Juniper").waitFor();
    assert.equal(await page.evaluate(() => mock.roster.bots.length), 1);
    assert.deepEqual(await sent(page), []);
    // What waits in the message box outlives a restart too.
    await page.reload();
    await box(page).waitFor();
    await page.waitForFunction(() =>
      document.querySelector(".composer textarea").value.startsWith("Draft"),
    );

    // Posse was quit in the middle of a sign-in, so nothing waits any more.
    const other = await open();
    await button(other, "Continue with ChatGPT").click();
    await title(other, "Finish in your browser");
    await now(other, { signing: false });
    await other.reload();
    await setup(other)
      .getByText(/ChatGPT sign-in didn’t finish/)
      .waitFor();
    assert.deepEqual(other.problems, []);
    return page;
  },

  // Not now is an answer. The empty chat has the way back.
  async later() {
    const page = await open();
    await button(page, "Set up later").click();
    await setup(page).waitFor({ state: "detached" });
    const connect = page.getByRole("button", {
      name: "Connect ChatGPT or Claude",
      exact: true,
    });
    await connect.waitFor();
    await picture(page, "later");
    await page.reload();
    await connect.waitFor();
    assert.equal(await setup(page).count(), 0, "nobody is asked twice");
    await connect.click();
    await title(page, "Choose your AI");
    await button(page, "Continue with ChatGPT").click();
    await title(page, "Finish in your browser");
    await now(page, { signing: false, subscription: true });
    await title(page, "Meet your first bot");
    await setup(page).getByLabel("What should it help with first?").fill("");
    await button(page, "Start chatting").click();
    await page.getByText("Hey! What are we working on?").first().waitFor();
    assert.equal(await box(page).inputValue(), "");

    // Someone with a key goes to the page for keys, and can come back.
    const keyed = await open({ known: { canLogin: false } });
    await title(keyed, "Choose your AI");
    assert.equal(await button(keyed, "Continue with ChatGPT").count(), 0);
    await button(keyed, "Gemini").click();
    await setup(keyed).getByLabel("Google Gemini API key").waitFor();
    await button(keyed, "Back").click();
    await title(keyed, "Choose your AI");
    assert.deepEqual(keyed.problems, []);
    return page;
  },

  // A sign-in started from the model menu still counts once that is closed.
  async menu() {
    const page = await open();
    await button(page, "Set up later").click();
    await page.locator(".model-chip").click();
    await page
      .locator(".model-picker")
      .getByRole("button", { name: "Continue with ChatGPT" })
      .click();
    await page.waitForFunction(() => known.signing);
    await page.keyboard.press("Escape");
    await page.locator(".model-picker").waitFor({ state: "detached" });
    await now(page, { signing: false, subscription: true });
    await page.locator(".model-chip", { hasText: "GPT-6.2 Sol" }).waitFor();
    await page.getByText("Hey! What are we working on?").first().waitFor();
    return page;
  },

  // People who already use Posse never see any of it.
  async existing() {
    const chatting = fresh({
      auth: "chatgpt",
      remote_model: "gpt-6.2-sol",
      preview: "Done.",
      created: "2026-12-20T09:00:00Z",
    });
    // One who never answered the old card but chats, and one from before it.
    for (const welcome of [true, false]) {
      const state = structuredClone(chatting);
      state.roster.welcome = welcome;
      const page = await open({ known: { subscription: true } }, state);
      await page.locator(".composer textarea").waitFor();
      await page.waitForTimeout(300);
      assert.equal(await setup(page).count(), 0);
      assert.deepEqual(page.problems, []);
      await page.close();
    }
    // A plan that was disconnected: only the connection, then the same chat.
    const state = structuredClone(chatting);
    state.roster.welcome = false;
    Object.assign(state.roster.bots[0], { auth: "none", remote_model: null });
    state.events.main = [
      ["user", "Hello"],
      ["text", "Done."],
      ["done", "completed"],
    ].map(([kind, value], i) => ({
      seq: 10 + i,
      run: "r1",
      kind,
      value,
      created: "2026-12-20T09:00:00Z",
    }));
    const page = await open({}, state);
    await box(page).fill("half a thought");
    await page
      .getByRole("button", { name: "Connect ChatGPT or Claude to start" })
      .click();
    await button(page, "Continue with ChatGPT").click();
    await title(page, "Finish in your browser");
    await now(page, { signing: false, subscription: true });
    await setup(page).waitFor({ state: "detached" });
    assert.equal(await box(page).inputValue(), "half a thought");
    assert.ok(!(await page.evaluate(() => known.did)).includes("hello:"));
    return page;
  },

  // Making another bot: once, however often it is asked for.
  async another() {
    const page = await open(
      {},
      (() => {
        const state = fresh({ auth: "chatgpt", remote_model: "gpt-6.2-sol" });
        state.roster.welcome = false;
        return state;
      })(),
    );
    const make = async () => {
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await page.getByRole("button", { name: "New bot", exact: true }).click();
    };
    const field = page.getByPlaceholder("Bot name");
    await make();
    await field.fill("Luna");
    // Closed by accident, and there again.
    await page.keyboard.press("Escape");
    await field.waitFor({ state: "detached" });
    await make();
    assert.equal(await field.inputValue(), "Luna");
    await now(page, { drop: ["create"] });
    await field.press("Enter");
    await page.getByText(/You won’t get the bot twice/).waitFor();
    await field.press("Enter");
    await field.waitFor({ state: "detached" });
    await page.locator(".row", { hasText: "Luna" }).waitFor();
    assert.equal(await page.evaluate(() => known.made), 1);
    assert.equal(await page.evaluate(() => mock.roster.bots.length), 2);
    // Cancel means it, and a bot that was made leaves nothing behind.
    await make();
    assert.equal(await field.inputValue(), "");
    await field.fill("Nobody");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await make();
    assert.equal(await field.inputValue(), "");
    return page;
  },

  // Small windows, both looks, and less motion.
  async sizes() {
    let page;
    for (const [width, height] of [
      [1440, 900],
      [700, 420],
      [390, 780],
      [320, 480],
    ])
      for (const dark of [true, false]) {
        page = await open({ width, height, dark });
        const what = `${width} by ${height}, ${dark ? "dark" : "light"}`;
        await title(page, "Choose your AI");
        await fits(page, what);
        await picture(page, `size-${width}-${dark ? "dark" : "light"}-1`);
        await now(page, { claudeFound: true, claudePlan: "Max" });
        await page.evaluate(() => dispatchEvent(new Event("focus")));
        await button(page, "Continue with Claude").click();
        await title(page, "Use the Claude account on this Mac?");
        await fits(page, "Claude, " + what);
        await picture(page, `size-${width}-${dark ? "dark" : "light"}-2`);
        await button(page, "Use this account").click();
        await title(page, "Meet your first bot");
        await fits(page, "main bot, " + what);
        await button(page, "Start chatting").scrollIntoViewIfNeeded();
        await picture(page, `size-${width}-${dark ? "dark" : "light"}-3`);
        // Words stay readable against what is behind them.
        const contrast = await setup(page).evaluate((el) => {
          const canvas = document.createElement("canvas").getContext("2d");
          const light = (color) => {
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(
              (c) =>
                c / 255 <= 0.03928
                  ? c / 255 / 12.92
                  : ((c / 255 + 0.055) / 1.055) ** 2.4,
            );
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const behind = light(getComputedStyle(el).backgroundColor);
          return [...el.querySelectorAll("h1, p, small, label")].map((x) => {
            const front = light(getComputedStyle(x).color);
            const [a, b] = [front, behind].sort((x, y) => y - x);
            return (a + 0.05) / (b + 0.05);
          });
        });
        assert.ok(Math.min(...contrast) >= 4.5, "contrast, " + what);
        assert.deepEqual(page.problems, []);
        if (width !== 320 || dark) await page.close();
      }
    const moving = await open({ still: false });
    const motion = (p) =>
      p
        .locator(".setup-page")
        .evaluate((el) => getComputedStyle(el).animationName);
    await title(moving, "Choose your AI");
    assert.equal(await motion(moving), "setup-in");
    assert.equal(await motion(page), "none");
    await moving.close();
    return page;
  },
};

const only = process.env.ONLY?.split(",");
const waiting = Object.entries(parts).filter(
  ([name]) => !only || only.includes(name),
);
// Each part has a window of its own, so four at a time don't get in each
// other's way.
async function lane() {
  for (let next; (next = waiting.shift());) {
    const [name, run] = next;
    const page = await run().catch((error) => {
      throw Error("Failed: " + name, { cause: error });
    });
    assert.deepEqual(page.problems, [], name);
    console.log("Passed: " + name);
    await page.close();
  }
}
try {
  await Promise.all([1, 2, 3, 4].map(lane));
} finally {
  await browser.close();
}
