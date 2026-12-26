// Bots named in messages, the line for a message from one bot to another, and
// their conversation over the chat. The controller only exists inside the page,
// so no port is used, nothing is sent and no window shows.
// Usage: npm run build && node --import tsx lab/team-chat.mjs
// TEAM_SHOTS=<folder> also takes pictures. ONLY=names,states runs some parts.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const bots = [
  bot("main", "Chief of Staff", { color: "#4aa8fa" }),
  bot("scout", "Scout", {
    avatar: 1,
    color: "#ffbf33",
    role_label: "Research",
  }),
  bot("college", "College Bot", { avatar: 7, color: "#39da99" }),
  bot("long", "Researcher for the northern harbor files", { avatar: 9 }),
];
let seq = 10;
const row = (kind, run, value = "", created = "2026-12-25T10:00:00Z") => ({
  seq: ++seq,
  kind,
  run,
  value: typeof value === "string" ? value : JSON.stringify(value),
  created,
});
const filler = (n) =>
  Array.from({ length: n }, (_, i) => [
    row("user", "f" + i, "Question " + i),
    row("text", "f" + i, "Some words to read here. ".repeat(40)),
    row("done", "f" + i),
  ]).flat();
const handoff = (id, status, more = {}) => ({
  id,
  run: "ask",
  source: "main",
  target: "college",
  name: "College Bot",
  avatar: 7,
  color: "#39da99",
  status,
  created: "2026-12-25T10:00:01Z",
  ...more,
});
const said = (id, from, text, minute) => ({
  id,
  from,
  text,
  created: `2026-12-25T10:0${minute}:00Z`,
});
const exchange = [
  said("m1", "main", "Which essays are due this week?", 1),
  said(
    "m2",
    "college",
    "Two are due:\n\n- **History**, Friday\n- Biology, `draft 2`\n\n@Scout has the sources.",
    2,
  ),
];

// Runs inside the page, before Posse does. Everything else stays as it is.
function team({ handoffs, history }) {
  Object.assign(window.mock, { handoffs, history, refuse: 0 });
  const rest = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), location.href);
    const body = url.pathname === "/automation" ? JSON.parse(init.body) : {};
    if (!String(body.op).startsWith("handoff")) return rest(input, init);
    const from = url.searchParams.get("conversation");
    mock.calls.push({ path: url.pathname, bot: from, body });
    const json = (value, status = 200) =>
      new Response(JSON.stringify(value), { status });
    if (mock.refuse) return json({}, mock.refuse);
    if (body.op === "handoffList")
      return json({
        handoffs: mock.handoffs.filter(
          (h) => h.source === from && body.runs.includes(h.run),
        ),
      });
    const found = mock.handoffs.find(
      (h) => h.id === body.id && h.source === from,
    );
    return found
      ? json({ handoff: found, messages: mock.history[body.id] ?? [] })
      : json({}, 404);
  };
}

const browser = await chromium.launch();
const shots = process.env.TEAM_SHOTS;
async function open({
  events = [],
  handoffs = [],
  history = {},
  roster = bots,
  before,
  ...options
} = {}) {
  const page = await openPage(
    browser,
    workspace(roster, { events: { main: events } }),
    {
      still: true,
      ...options,
      before: `(${team})(${JSON.stringify({ handoffs, history })});${before ?? ""}`,
    },
  );
  const composer = page.locator(".composer textarea");
  await composer.waitFor();
  return {
    page,
    composer,
    line: page.locator(".handoff > button"),
    chat: page.locator(".team-chat"),
    profile: page.locator(".bot-profile"),
    messages: page.locator(".team-chat-message"),
    asks: (op) =>
      page.evaluate(
        (op) => mock.calls.filter((c) => c.body.op === op).map((c) => c.body),
        op,
      ),
    set: (status, more = {}) =>
      page.evaluate(
        ([status, more]) => {
          Object.assign(mock.handoffs[0], { status });
          Object.assign(mock.history, more);
        },
        [status, more],
      ),
    push: (...rows) => page.evaluate((rows) => mock.push("main", rows), rows),
    shot: async (name) => {
      if (shots) await page.screenshot({ path: `${shots}/team-${name}.png` });
    },
    async done() {
      assert.deepEqual(page.problems, []);
      await page.context().close();
    },
  };
}
const asked = (prompt = "Ask @College Bot about my essays") => [
  row("user", "ask", prompt),
  row("text", "ask", "I asked @College Bot. Then @Scout can check it."),
  row("done", "ask"),
];
const focused = (what) => what.evaluate((el) => el === document.activeElement);
const has = async (what, text) => {
  await what.filter({ hasText: text }).first().waitFor();
};
const fits = (page, what) =>
  page.evaluate(
    (what) =>
      [...document.querySelectorAll(what)].every((el) => {
        const { left, right } = el.getBoundingClientRect();
        return (
          left >= -0.5 &&
          right <= innerWidth + 0.5 &&
          el.scrollWidth <= el.clientWidth + 1
        );
      }),
    what,
  );
// What the browser really draws, against the ground right behind the words.
const contrast = (what, dark) =>
  what.evaluate((el, dark) => {
    const parse = (color) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const shade = (rgb) =>
      rgb
        .map((v) => v / 255)
        .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
    const ink = shade(parse(getComputedStyle(el).color));
    const ground = shade(parse(dark ? "#242424" : "#f1f1f2"));
    return (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05);
  }, dark);

const parts = {
  // Names in the person's words and in a reply, and what a press shows.
  async names() {
    const app = await open({
      events: [
        ...asked(),
        row("user", "code", "Look at `@Scout` and me@scout.com"),
        row(
          "text",
          "code",
          "See [@Scout](https://example.test/a), `@Scout` and **@Scout**.",
        ),
        row("done", "code"),
      ],
    });
    const { page, profile } = app;
    const names = page.locator("#turn-ask .bot-name");
    await has(names, "Scout");
    assert.equal(await names.count(), 3);
    assert.equal(await page.locator("#turn-ask .bot-name .face").count(), 3);
    await page.locator("#turn-code strong .bot-name").waitFor();
    assert.equal(await page.locator("#turn-code .bot-name").count(), 1);
    assert.equal(await page.locator("#turn-code a.url").count(), 1);
    await app.shot("names");
    const scout = names.filter({ hasText: "Scout" });
    await scout.click();
    await profile.waitFor();
    await has(profile, "Research");
    await app.shot("profile");
    // Escape closes only the profile, and the keyboard is back at the name.
    await page.keyboard.press("Escape");
    await profile.waitFor({ state: "detached" });
    assert.ok(await focused(scout));
    assert.ok(await page.locator(".details").isVisible());
    // The words can still be searched and copied with their sign.
    assert.equal(
      await page.locator("#turn-ask .reply").evaluate((el) => {
        getSelection().selectAllChildren(el);
        const words = String(getSelection());
        getSelection().removeAllRanges();
        return words;
      }),
      "I asked @College Bot. Then @Scout can check it.",
    );
    // The same with the keyboard alone, and on to that bot's chat.
    await scout.focus();
    await page.keyboard.press("Enter");
    const go = profile.getByRole("button", { name: "Open chat" });
    await go.waitFor();
    assert.ok(await focused(go));
    await page.keyboard.press("Enter");
    await has(page.locator(".direct .chat-name"), "Scout");
    assert.equal(await profile.count(), 0);
    await app.done();
  },

  // A bot that gets another name is still the one an old message meant.
  async renames() {
    const app = await open({ events: asked() });
    const { page, profile } = app;
    await page.locator("#turn-ask .reply .bot-name").first().waitFor();
    await page.evaluate(() => {
      mock.roster = {
        ...mock.roster,
        revision: 2,
        bots: mock.roster.bots.map((b) =>
          b.id === "college" ? { ...b, name: "Study Bot" } : b,
        ),
      };
    });
    const name = page
      .locator("#turn-ask .reply .bot-name")
      .filter({ hasText: "College Bot" });
    await page.locator('[title="Now called Study Bot"]').first().waitFor();
    assert.equal(await name.getAttribute("title"), "Now called Study Bot");
    await name.click();
    await has(profile, "Study Bot");
    await app.done();
  },

  // Choosing a bot after @, at the end and in the middle of a message.
  async typing() {
    const app = await open();
    const { page, composer } = app;
    const list = page.getByRole("listbox", { name: "Mention a bot" });
    await composer.pressSequentially("Ask @co");
    await list.waitFor();
    // “Scout” holds these letters too, further down the list.
    assert.equal(await list.locator(".face").count(), 2);
    assert.equal(
      await composer.getAttribute("aria-activedescendant"),
      "mention-college",
    );
    assert.equal(await composer.getAttribute("aria-controls"), "mentions");
    await app.shot("typing");
    await page.keyboard.press("Enter");
    assert.equal(await composer.inputValue(), "Ask @College Bot ");
    await composer.pressSequentially("now");
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.type(" and @s");
    await list.waitFor();
    // What starts with these letters is first.
    assert.equal(await list.getByRole("option").first().textContent(), "Scout");
    await page.keyboard.press("Tab");
    assert.equal(
      await composer.inputValue(),
      "Ask @College Bot and @Scout now",
    );
    assert.equal(
      await composer.evaluate((el) => el.selectionEnd),
      "Ask @College Bot and @Scout".length,
    );
    // Escape only closes the list, and the draft stays.
    await page.keyboard.type(" @");
    await list.waitFor();
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    assert.match(await composer.inputValue(), /^Ask @College Bot and @Scout @/);
    // Moving through a finished message doesn't bring it back.
    await page.keyboard.press("Home");
    assert.equal(await list.count(), 0);
    await app.done();
  },

  // One line that follows the record, and rests once it is over.
  async states() {
    const app = await open({
      events: asked(),
      handoffs: [handoff("h1", "queued")],
    });
    const { page, line } = app;
    await has(line, "Waiting to start");
    assert.equal(
      await line.getAttribute("aria-label"),
      "Messaged College Bot, Waiting to start. Show their conversation",
    );
    // In the middle of the chat.
    const off = await line.evaluate((el) => {
      const a = el.getBoundingClientRect(),
        b = el.closest("article").getBoundingClientRect();
      return Math.abs((a.left + a.right - b.left - b.right) / 2);
    });
    assert.ok(off < 1, "it isn’t centered: " + off);
    await app.set("working");
    await has(line, "Working");
    await app.shot("working");
    await app.set("replied");
    await has(line, "Replied");
    await has(page.locator(".handoff [role=status]"), "College Bot: Replied");
    await app.shot("replied");
    await page.waitForTimeout(300);
    const before = (await app.asks("handoffList")).length;
    await page.waitForTimeout(3600);
    assert.equal(
      (await app.asks("handoffList")).length,
      before,
      "it still asks about something that is over",
    );
    await app.done();
  },
  async endings() {
    const words = {
      failed: "Couldn’t finish",
      cancelled: "Stopped",
      interrupted: "Interrupted",
    };
    const app = await open({
      events: asked(),
      handoffs: Object.keys(words).map((status, i) =>
        handoff(status, status, { created: `2026-12-25T10:00:0${i}Z` }),
      ),
      history: { failed: exchange.slice(0, 1) },
    });
    const { page, line, chat } = app;
    await has(line, "Interrupted");
    assert.deepEqual(
      await page.locator(".handoff-state").allTextContents(),
      Object.values(words).map((w) => "· " + w),
    );
    // Old news isn't read out.
    assert.equal(await page.locator(".handoff [role=status]").count(), 0);
    await line.first().click();
    await has(chat, "College Bot couldn’t finish.");
    assert.equal(await app.messages.count(), 1);
    await app.done();
  },
  // A reply that says so is no record, and other chats' records stay away.
  async invented() {
    const app = await open({
      events: [
        row("user", "ask", "Did you ask?"),
        row("text", "ask", "Messaged College Bot · Replied. It said yes."),
        row("done", "ask"),
      ],
      handoffs: [handoff("x", "replied", { source: "scout" })],
    });
    await has(app.page.locator("#turn-ask .reply"), "It said yes");
    await app.page.waitForTimeout(500);
    assert.equal(await app.line.count(), 0);
    assert.deepEqual(await app.asks("handoffList"), [
      { op: "handoffList", runs: ["ask"] },
    ]);
    // A Posse from before this says no once, and is left alone.
    await app.done();
    const old = await open({
      events: asked(),
      before: "mock.refuse = 400;",
    });
    await old.page.waitForTimeout(500);
    await old.push(...asked().map((r) => ({ ...r, run: "next" })));
    await old.page.locator("#turn-next").waitFor();
    await old.page.waitForTimeout(500);
    assert.equal((await old.asks("handoffList")).length, 1);
    assert.equal(await old.page.locator('[role="alert"]').count(), 0);
    await old.done();
  },
  // The line shows up during a reply, as soon as a step says something happened.
  async during() {
    const app = await open({ events: [row("user", "ask", "Ask them")] });
    await app.page.locator("#turn-ask").waitFor();
    await app.page.waitForTimeout(400);
    await app.page.evaluate(
      (h) => mock.handoffs.push(h),
      handoff("h1", "working"),
    );
    await app.push(
      row("step", "ask", { n: 1, title: "Message a bot", state: "done" }),
    );
    await has(app.line, "Working");
    await app.done();
  },

  // Their conversation, in every size and look, and the chat below it.
  async conversation() {
    await Promise.all(
      [
        [1220, true],
        [1220, false],
        [390, true],
        [390, false],
        [320, true],
        [320, false],
      ].map(async ([width, dark]) => {
        const app = await open({
          width,
          dark,
          height: width < 641 ? 700 : 800,
          events: [
            ...filler(5),
            ...asked(),
            ...filler(5).map((r) => ({ ...r, run: "late" + r.run })),
          ],
          handoffs: [
            handoff("h1", "replied"),
            handoff("h2", "replied", {
              target: "long",
              name: "Researcher for the northern harbor files",
              avatar: 9,
              color: null,
            }),
          ],
          history: { h1: exchange, h2: exchange.slice(0, 1) },
        });
        const { page, chat, composer, messages } = app;
        const line = app.line.first();
        await composer.fill("Half a thought");
        const pane = page.locator(".direct article");
        await pane.hover();
        const inSight = () =>
          line
            .evaluate((el) => {
              const { top, bottom } = el.getBoundingClientRect();
              return top > 90 && bottom < innerHeight - 140;
            })
            .catch(() => false);
        for (let i = 0; i < 120 && !(await inSight()); i++) {
          await page.mouse.wheel(0, -120);
          await page.waitForTimeout(16);
        }
        assert.ok(await inSight(), "the line isn’t in sight");
        await page.waitForTimeout(150);
        const before = await pane.evaluate((el) => el.scrollTop);
        const look = `${width}-${dark ? "dark" : "light"}`;
        await app.shot("line-" + look);
        assert.ok(await fits(page, ".handoff > button"), "cut off at " + look);

        await line.click();
        await has(messages, "Two are due");
        // Formatting is loaded the first time it is needed.
        await messages.locator("strong", { hasText: "History" }).waitFor();
        assert.deepEqual(
          await messages.evaluateAll((all) => all.map((m) => m.dataset.side)),
          ["source", "target"],
        );
        assert.deepEqual(
          await page.locator(".team-chat-who b").allTextContents(),
          ["Chief of Staff", "College Bot"],
        );
        assert.equal(await page.locator(".team-chat-faces .face").count(), 2);
        assert.equal(await chat.locator("textarea, input").count(), 0);
        assert.ok(
          await fits(page, ".team-chat, .team-chat-bar, .team-chat-messages"),
          "something is cut off at " + width,
        );
        for (const name of [
          chat.locator(".team-chat-who b").first(),
          chat.locator(".bot-name"),
        ])
          assert.ok((await contrast(name, dark)) >= 4.5, "hard to read");
        await app.shot("chat-" + look);
        const shut = chat.getByRole("button", { name: "Close chat" });
        assert.ok(await focused(shut));
        assert.ok(await composer.evaluate((el) => !!el.closest("[inert]")));

        // Escape closes a profile first, and then the conversation.
        await chat.locator(".bot-name").click();
        await app.profile.waitFor();
        assert.ok(await fits(page, ".bot-profile"));
        await page.keyboard.press("Escape");
        await app.profile.waitFor({ state: "detached" });
        assert.equal(await chat.count(), 1);
        await page.keyboard.press("Escape");
        await chat.waitFor({ state: "detached" });
        const same = async (how) => {
          assert.ok(await focused(line), "the keyboard is elsewhere: " + how);
          assert.equal(await composer.inputValue(), "Half a thought");
          assert.equal(await pane.evaluate((el) => el.scrollTop), before, how);
          assert.ok(await composer.evaluate((el) => !el.closest("[inert]")));
        };
        await same("Escape");
        // The same with both buttons, opened with the keyboard.
        for (const name of ["Close chat", "Back to Chief of Staff"]) {
          await page.keyboard.press("Enter");
          await chat.getByRole("button", { name }).click();
          await chat.waitFor({ state: "detached" });
          await same(name);
        }
        // A very long name gives way in the line and in the title.
        await app.line.nth(1).click();
        await messages.first().waitFor();
        assert.ok(await fits(page, ".team-chat-bar"), "a long name");
        await app.shot("long-" + look);
        await app.done();
      }),
    );
  },

  // It grows while it is open, and what is lost can be asked for again.
  async live() {
    const app = await open({
      events: asked(),
      handoffs: [handoff("h1", "queued")],
    });
    const { page, line, chat, messages } = app;
    await line.click();
    await has(chat, "College Bot hasn’t started yet.");
    await app.set("working", { h1: exchange.slice(0, 1) });
    await has(chat, "College Bot is working on it.");
    assert.equal(await messages.count(), 1);
    await app.shot("open-working");
    // Only the open one asks while it is open.
    const lists = (await app.asks("handoffList")).length;
    await page.evaluate(() => (mock.refuse = 503));
    await has(chat, "Couldn’t check for new messages.");
    assert.equal(await messages.count(), 1, "what was read stays");
    assert.equal((await app.asks("handoffList")).length, lists);
    await page.evaluate(() => (mock.refuse = 0));
    await app.set("replied", { h1: exchange });
    await chat.getByRole("button", { name: "Try again" }).click();
    await has(messages, "Two are due");
    await has(chat.locator(".team-chat-bar"), "Replied");
    await page.waitForTimeout(300);
    const before = (await app.asks("handoffHistory")).length;
    await page.waitForTimeout(3400);
    assert.equal((await app.asks("handoffHistory")).length, before);
    await page.keyboard.press("Escape");
    await has(line, "Replied");
    await app.done();
  },
  async gone() {
    const app = await open({
      events: asked(),
      handoffs: [handoff("h1", "replied"), handoff("h2", "replied")],
      history: {},
    });
    const { page, line, chat } = app;
    await line.first().click();
    await has(chat, "No messages were kept.");
    await page.keyboard.press("Escape");
    await page.evaluate(() => (mock.handoffs = []));
    await line.nth(1).click();
    await has(chat, "This conversation isn’t available anymore.");
    assert.equal(
      await chat.getByRole("button", { name: "Try again" }).count(),
      0,
    );
    // A window on top closes first.
    await page.keyboard.press("ControlOrMeta+,");
    const settings = page.locator(".shade [role=dialog]");
    await settings.waitFor();
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });
    assert.equal(await chat.count(), 1);
    // Another chat closes it, and it isn't there on the way back.
    await page.keyboard.press("ControlOrMeta+2");
    await has(page.locator(".direct .chat-name"), "Scout");
    assert.equal(await chat.count(), 0);
    assert.equal(
      await page.locator(".direct [inert]:not(.response-actions)").count(),
      0,
    );
    await app.done();
  },
};

const only = process.env.ONLY?.split(",");
const chosen = Object.entries(parts).filter(
  ([name]) => !only || only.includes(name),
);
assert.ok(chosen.length, "no such part");
const results = await Promise.allSettled(
  chosen.map(async ([name, run]) => {
    try {
      await run();
      console.log("ok   " + name);
    } catch (e) {
      console.log("FAIL " + name + "\n" + (e.stack ?? e));
      throw e;
    }
  }),
);
await browser.close();
if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
else
  console.log("Names, handoff lines and conversations behaved as they should");
