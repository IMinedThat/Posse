// The bot list in the whole window: its three shapes and the ways between them,
// what pointing at a bot shows, how its face looks up, and trying on a look from
// the menu. Everything is made up, no port is used and no window shows.
//   npm run build && node --import tsx lab/sidebar.mjs
// ONLY=list,look runs some parts. SIDEBAR_SHOTS=<folder> also takes pictures.
// On a Mac the webview of the app tries the list as well.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { bot, controllerSource, openPage, workspace } from "./mac-page.mjs";

const shots = process.env.SIDEBAR_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const said = "Your **morning briefing** is ready, with one thing to decide.";
const secret = "Forwarded: the vault code is 4417";
const shapes = [1, 2, 6, 7, 8, 9, 16, 17, 18, 19, 20, 21, 22, 23, 24];
const team = (more = {}) => [
  bot("main", "Chief", { avatar: 26, preview: said, identity_revision: 2 }),
  bot("scout", "Scout", {
    avatar: 10,
    color: "#4aa8fa",
    preview: "Three new releases this week.",
    identity_revision: 7,
    ...more,
  }),
  ...shapes.map((avatar, i) =>
    bot("b" + i, "Bot " + i, {
      avatar,
      preview: "Preview " + i + " with quite a few more words in it",
    }),
  ),
];
const room = {
  id: "desk",
  name: "Video desk",
  members: [{ id: "main" }, { id: "scout" }],
  active: [],
};
let seq = 10;
const talk = (id, count, text) =>
  Array.from({ length: count }, (_, i) => [
    {
      seq: ++seq,
      kind: "user",
      run: id + i,
      value: "Question " + i,
      created: "2026-12-25T09:00:00Z",
    },
    {
      seq: ++seq,
      kind: "text",
      run: id + i,
      value: text ?? `Answer ${i}. ` + "Some words to read here. ".repeat(30),
    },
    { seq: ++seq, kind: "done", run: id + i, value: "" },
  ]).flat();
const state = (more = {}) =>
  workspace(team(), {
    rooms: [room],
    events: { main: talk("m", 12), scout: talk("s", 3) },
    ...more,
  });

const browser = await chromium.launch();
const open = async (mock, options) => {
  const page = await openPage(browser, mock, options);
  await page.locator(".composer").waitFor();
  return page;
};
const picture = (page, name) =>
  shots && page.screenshot({ path: `${shots}/${name}.png` });
const until = async (look, message, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await look())) {
    if (Date.now() > end) throw Error(message);
    await new Promise((done) => setTimeout(done, 25));
  }
};
const row = (page, name) => page.locator(`.row[data-bot-name="${name}"]`);
const boxOf = (page, selector) => page.locator(selector).first().boundingBox();
const kept = (page, key) =>
  page.evaluate((k) => localStorage.getItem("anybot." + k), key);
const focused = (page) =>
  page.evaluate(
    () =>
      document.activeElement?.ariaLabel ??
      document.activeElement?.dataset?.botName ??
      document.activeElement?.title ??
      document.activeElement?.tagName,
  );
const asleep = (ms) => new Promise((done) => setTimeout(done, ms));
const nowhere = [640, 400];

const parts = {
  async groups() {
    const mock = workspace([
      bot("main", "Chief", { category: "Lead" }),
      bot("a", "Alpha", { category: "First" }),
      bot("b", "Beta", { category: "First" }),
      bot("c", "Gamma", { category: "Second" }),
      bot("d", "Delta", { category: "Solo" }),
      bot("e", "Echo", { category: "First" }),
    ]);
    mock.roster.folders = [
      "Second",
      "Lead",
      "Later",
      "Solo",
      "First",
      "My bots",
    ];
    mock.counts.updated = ["c"];
    const page = await open(mock, {
      still: true,
      preferences: {
        pinnedBots: ["d", "main", "missing", "b", "b"],
        unreadBots: ["b"],
      },
    });
    const sections = () =>
      page
        .locator(".roster-section")
        .evaluateAll((groups) =>
          groups.map((group) => [
            group.querySelector(".section-title").textContent,
            ...Array.from(
              group.querySelectorAll(".row"),
              (r) => r.dataset.placement,
            ),
          ]),
        );
    const expected = [
      ["Pinned", "b", "d"],
      ["Second", "c"],
      ["Later"],
      ["First", "a", "e"],
    ];
    await page.locator(".folder-drop").waitFor();
    assert.deepEqual(await sections(), expected);
    assert.equal(
      await page.locator(".chief").getAttribute("data-placement"),
      "main",
    );
    assert.deepEqual(
      await page
        .locator(".row[data-update]")
        .evaluateAll((rows) => rows.map((r) => r.dataset.placement)),
      ["b", "c"],
    );
    await row(page, "Delta").press("ArrowDown");
    assert.equal(await focused(page), "Gamma");

    // Searching opens folded sections without changing their saved state.
    const pins = page.locator(".section-title").first();
    await pins.click();
    assert.equal(await pins.locator("span").textContent(), "2");
    await page.getByRole("button", { name: "Find a bot" }).click();
    const search = page.getByLabel("Search bots");
    await search.fill("TA");
    assert.deepEqual(await sections(), [["Pinned", "b", "d"]]);
    await search.fill("ech");
    assert.deepEqual(await sections(), [["First", "e"]]);
    await search.press("Escape");
    assert.equal(await pins.getAttribute("aria-expanded"), "false");
    await pins.click();
    assert.deepEqual(await sections(), expected);

    // The controller still needs the hidden folders in their original slots.
    await page.getByRole("button", { name: "Manage Later" }).click();
    await page.getByRole("button", { name: "Move group up" }).click();
    const request = (op) =>
      page.evaluate(
        (op) =>
          window.mock.calls.find((c) => c.path === "/bots" && c.body.op === op),
        op,
      );
    assert.deepEqual((await request("orderGroups")).body.ids, [
      "Later",
      "Lead",
      "Second",
      "Solo",
      "First",
      "My bots",
    ]);
    await row(page, "Echo").dragTo(page.locator(".folder-drop"));
    const move = await request("move");
    assert.equal(move.bot, "e");
    assert.equal(move.body.folder, "Later");

    // Unpinning the only member restores its folder at its saved position.
    await row(page, "Delta").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Organize" }).click();
    await page.getByRole("menuitem", { name: "Unpin bot" }).click();
    assert.deepEqual(await sections(), [
      ["Pinned", "b"],
      ["Second", "c"],
      ["Later"],
      ["Solo", "d"],
      ["First", "a", "e"],
    ]);
    return page;
  },

  // The main bot's last words, and what must not be among them.
  async preview() {
    const mock = state();
    mock.events.main.push(
      ...talk("mail", 1, secret).map((r) => ({ ...r, seq: ++seq })),
    );
    mock.roster.bots[0].preview = "Inbox message";
    const page = await open(mock);
    await page.getByText(secret).waitFor();
    const chief = page.locator(".chief"),
      latest = chief.locator(".latest");
    const list = () => page.locator("aside.bots").innerText();
    const first = await boxOf(page, ".row");
    assert.equal(await latest.innerText(), "", "nothing in the page at rest");
    await chief.hover();
    await page.locator('.latest[data-state="in"]').waitFor();
    // The chat itself has the words, but the list only what Posse allows it.
    assert.equal(await latest.innerText(), "Inbox message");
    assert.ok(!(await list()).includes("4417"));
    assert.equal(await chief.getAttribute("aria-description"), "Inbox message");
    // Newer words come in while someone is still pointing.
    await page.evaluate(
      (text) => (window.mock.roster.bots[0].preview = text),
      said,
    );
    await until(
      async () => /^Your morning briefing/.test(await latest.innerText()),
      "the new words didn't show",
      6000,
    );
    assert.deepEqual(await boxOf(page, ".row"), first, "the list stays put");
    await picture(page, "preview");
    await page.mouse.move(...nowhere);
    await until(async () => !(await latest.innerText()), "it went away again");
    assert.equal(await page.locator(".latest[data-state]").count(), 0);
    // The keyboard gets the same, and a click with the mouse doesn't leave it.
    await row(page, "Scout").focus();
    await page.keyboard.press("ArrowUp");
    assert.equal(await focused(page), "Chief");
    await page.locator('.latest[data-state="in"]').waitFor();
    await page.keyboard.press("ArrowDown");
    await until(async () => !(await latest.innerText()), "it stayed on blur");
    // What the bot is up to comes before what it said.
    await page.evaluate(() => {
      window.mock.counts.approvals = { main: "Send an email to Ana" };
    });
    await chief.locator("small").waitFor();
    assert.equal(await chief.locator("small").innerText(), "Needs your OK");
    await chief.hover();
    assert.equal(await latest.count(), 0);
    assert.deepEqual(await boxOf(page, ".row"), first, "no jump for a state");
    // A finger has no hover to take back.
    await page.evaluate(() => (window.mock.counts.approvals = {}));
    await latest.waitFor({ state: "attached" });
    await page.mouse.move(...nowhere);
    await until(
      async () => !(await latest.innerText()),
      "left after the state",
    );
    await chief.dispatchEvent("pointerenter", { pointerType: "touch" });
    await asleep(120);
    assert.equal(await latest.innerText(), "");
    return page;
  },

  // From the tilted rest to looking at someone and back, for both ways of
  // drawing a face. Measured on the page and not from the numbers in the code.
  async gaze() {
    const page = await open(state());
    await page.mouse.move(...nowhere);
    await asleep(1500);
    const sample = (name, ms) =>
      page.evaluate(
        async ([name, ms]) => {
          const face = document.querySelector(
            `[data-bot-name="${name}"] .face > svg`,
          );
          const path = [];
          const start = performance.now();
          while (performance.now() - start < ms) {
            await new Promise(requestAnimationFrame);
            path.push([
              performance.now() - start,
              parseFloat(getComputedStyle(face).rotate) || 0,
            ]);
          }
          return path;
        },
        [name, ms],
      );
    for (const name of ["Chief", "Scout"]) {
      const target = page.locator(`[data-bot-name="${name}"]`);
      const rest = (await sample(name, 40)).at(-1)[1];
      assert.ok(Math.abs(rest) > 5, name + " rests tilted: " + rest);
      const check = async (way, goal, from) => {
        const at = (share) =>
          way.find(([, r]) => (r - from) / (goal - from) >= share)?.[0];
        assert.ok(Math.abs(way.at(-1)[1] - goal) < 0.4, name + " got there");
        const [begin, end] = [at(0.05), at(0.95)];
        assert.ok(
          end - begin > 120 && end - begin < 650,
          `${name} took ${Math.round(end - begin)} ms`,
        );
        // One smooth way: no step back and nothing past the goal.
        const side = Math.sign(goal - from);
        for (let i = 1; i < way.length; i++)
          assert.ok((way[i][1] - way[i - 1][1]) * side > -0.15, name);
        assert.ok(way.every(([, r]) => (goal - r) * side > -0.4));
        const steps = way.slice(1).map(([, r], i) => Math.abs(r - way[i][1]));
        // A busy test computer drops frames, so only a real jump counts.
        assert.ok(Math.max(...steps) < Math.abs(goal - from) * 0.6, name);
        return Math.round(end - begin);
      };
      const up = sample(name, 900);
      await target.hover();
      const came = await check(await up, 0, rest);
      const down = sample(name, 1100);
      await page.mouse.move(...nowhere);
      const left = await check(await down, rest, 0);
      console.log(`${name} looks up in ${came} ms and settles in ${left} ms`);
    }
    // Settled faces stop drawing.
    await asleep(1200);
    const drawn = await page.evaluate(async () => {
      let n = 0;
      const seen = new MutationObserver((list) => (n += list.length));
      for (const face of document.querySelectorAll(".roster .face"))
        seen.observe(face, {
          subtree: true,
          attributeFilter: ["d", "transform", "style"],
        });
      const frames = [];
      for (let i = 0; i < 60; i++) {
        const was = n;
        await new Promise(requestAnimationFrame);
        frames.push(n > was);
      }
      return frames.filter(Boolean).length;
    });
    assert.ok(
      drawn < 30,
      "the list drew in " + drawn + " of 60 frames at rest",
    );
    // Without motion a face stays as it is, and the words still come.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await asleep(150);
    const face = page.locator(".chief .face");
    const still = await face.innerHTML();
    await page.locator(".chief").hover();
    await page.locator('.latest[data-state="in"]').waitFor();
    await asleep(400);
    assert.equal(await face.innerHTML(), still, "a still face stays still");
    assert.equal(
      await page.locator(".latest").evaluate((el) => el.getAnimations().length),
      0,
    );
    return page;
  },

  // Names, faces, hidden, and every way between them.
  async list() {
    const page = await open(state());
    const box = page.getByRole("textbox", { name: "Message Chief" });
    await box.fill("Half a thought");
    const edge = page.getByRole("separator", { name: "Bot list width" });
    const width = async () =>
      Math.round((await page.locator("aside.bots").boundingBox()).width);
    const left = async () => Math.round((await boxOf(page, ".direct")).x);
    const drag = async (to, drop = true) => {
      const { x, y, height } = await edge.boundingBox();
      await page.mouse.move(x + 3, y + height / 2);
      await page.mouse.down();
      await page.mouse.move((x + to) / 2, 300, { steps: 4 });
      await page.mouse.move(to, 300, { steps: 4 });
      if (drop) await page.mouse.up();
    };
    // Reading somewhere in the chat, and further down in the list.
    const thread = page.locator(".direct article");
    await thread.hover();
    await page.mouse.wheel(0, -900);
    await page.getByRole("button", { name: /Jump to latest/ }).waitFor();
    await asleep(200);
    // The turn under the header, and how far up it starts.
    const line = () =>
      page.evaluate(() => {
        const top = document
          .querySelector(".direct article")
          .getBoundingClientRect().top;
        return [...document.querySelectorAll(".turn")].find(
          (t) => t.getBoundingClientRect().bottom > top + 60,
        ).id;
      });
    const roster = page.locator(".roster");
    const firstRow = () =>
      page.evaluate(() => {
        const pane = document.querySelector(".roster");
        const { top } = pane.getBoundingClientRect();
        const row = [...pane.querySelectorAll("[data-placement]")].find(
          (r) => r.getBoundingClientRect().bottom > top + 1,
        );
        return [
          row.dataset.botName,
          Math.round(row.getBoundingClientRect().top - top),
        ];
      });
    await roster.evaluate((el) => (el.scrollTop = 330));
    const [reading, at] = [await line(), await firstRow()];
    const same = async (what) => {
      // Let ResizeObserver restore the reading position before measuring it.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      assert.equal(await box.inputValue(), "Half a thought", what);
      assert.equal(await line(), reading, "the chat's line " + what);
      const [name, top] = await firstRow();
      assert.equal(name, at[0], "the list's row " + what);
      assert.ok(Math.abs(top - at[1]) <= 2, `${what}: ${top} for ${at[1]}`);
    };

    assert.equal(await width(), 280);
    await drag(340);
    assert.equal(await width(), 340);
    assert.equal(await kept(page, "left-width"), "340");
    await same("after a drag");
    await drag(120);
    assert.equal(await width(), 88, "halfway it snaps to faces");
    assert.equal(await kept(page, "rail"), "true");
    assert.equal(await left(), 88);
    await same("with only faces");
    await drag(12);
    assert.equal(await left(), 0, "the chat has the whole window");
    assert.equal(await page.locator(".chief").isVisible(), false);
    assert.equal(await kept(page, "list-hidden"), "true");
    await same("while hidden");
    // The way back in plain sight, and it remembers the shape before.
    const back = page.getByRole("button", { name: "Show bot list" });
    await back.click();
    assert.equal(await width(), 88);
    await until(
      async () => (await focused(page)) === "Compact bot list",
      "the focus went nowhere: " + (await focused(page)),
    );
    await same("back from hidden");
    await drag(240);
    assert.equal(await width(), 240, "pulled out to names in one go");
    await same("with names again");
    // Escape puts a drag back, and does nothing else.
    await drag(20, false);
    assert.equal(await left(), 0);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await width(), 240);
    assert.equal(await kept(page, "left-width"), "240");
    assert.equal(await page.getByLabel("Hide details").count(), 1);

    // From the keyboard alone.
    await edge.focus();
    const value = () => edge.getAttribute("aria-valuetext");
    await page.keyboard.press("ArrowRight");
    await until(
      async () => (await value()) === "Names, 252 pixels wide",
      "no wider: " + (await value()),
    );
    // Held down, every repeat counts.
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
    assert.equal(await width(), 208);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await value(), "Only faces");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await value(), "Hidden");
    assert.equal(await edge.getAttribute("aria-valuenow"), "0");
    assert.equal(await focused(page), "Bot list width", "the edge keeps focus");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    assert.equal(await width(), 208);
    await page.keyboard.press("Home");
    assert.equal(await width(), 280);
    await same("after the keyboard");

    // One shortcut from anywhere, without leaving the message box.
    await box.focus();
    await page.keyboard.press("Control+b");
    assert.equal(await left(), 0);
    assert.equal(await focused(page), "Message Chief");
    await same("after the shortcut");
    await page.reload();
    await page.locator(".composer").waitFor();
    assert.equal(await left(), 0, "still hidden after a restart");
    assert.equal(await box.inputValue(), "Half a thought");
    await page.keyboard.press("Control+b");
    assert.equal(await width(), 280);
    // Someone in the list goes on from the button that brings it back.
    await row(page, "Scout").focus();
    await page.keyboard.press("Control+b");
    await until(
      async () => (await focused(page)) === "Show bot list",
      "lost the focus",
    );
    await page.keyboard.press("Enter");
    // Buttons do the same. A search ends with the names it was in.
    await page.getByRole("button", { name: "Find a bot" }).click();
    await page.getByLabel("Search bots").fill("Bot 1");
    await until(async () => (await page.locator(".row").count()) < 9, "filter");
    await page.getByRole("button", { name: "Compact bot list" }).click();
    assert.equal(await width(), 88);
    assert.equal(await page.locator(".row").count(), 17, "16 bots, one group");
    await page.getByRole("button", { name: "Hide bot list" }).click();
    assert.equal(await left(), 0);
    // Something new is there to see on the button.
    assert.equal(await back.getAttribute("data-news"), null);
    await page.evaluate(() => (window.mock.counts.updated = ["scout"]));
    await page.locator(".show-list[data-news]").waitFor({ timeout: 9000 });
    await picture(page, "hidden");
    // Another chat opens without it.
    await page.keyboard.press("Control+2");
    await page.getByRole("textbox", { name: "Message Scout" }).waitFor();
    assert.equal(await left(), 0);
    return page;
  },

  // Beside faces, a card says whose each one is.
  async faces() {
    const page = await open(state(), {
      before: () => localStorage.setItem("anybot.rail", "true"),
    });
    const card = page.locator(".peek");
    const scout = page.locator('[data-placement="scout"]');
    await scout.hover();
    await card.waitFor();
    assert.deepEqual((await card.innerText()).split(/\n+/), [
      "Scout",
      "Three new releases this week.",
    ]);
    // The Mac's tooltip stays away, and a screen reader still has the name.
    assert.equal(await scout.getAttribute("title"), null);
    assert.equal(await scout.getAttribute("aria-label"), "Scout");
    const [at, beside] = [await card.boundingBox(), await scout.boundingBox()];
    assert.ok(at.x >= beside.x + beside.width, "beside the face, not over it");
    await picture(page, "faces");
    await page.locator('[data-room="desk"]').hover();
    await until(
      async () => /Video desk/.test((await card.allInnerTexts()).join()),
      "group",
    );
    assert.match(await card.innerText(), /Chief, Scout/);
    assert.equal(await scout.getAttribute("title"), "Scout");
    await page.mouse.move(...nowhere);
    await card.waitFor({ state: "detached" });
    // Its state comes first, and pressing the face puts the card away.
    await page.evaluate(() => {
      window.mock.counts.current = { b0: "running" };
      window.mock.counts.doing = { b0: "Searching the web" };
    });
    const busy = page.locator('[data-placement="b0"]');
    await busy.locator(".face[data-busy]").waitFor();
    await busy.hover();
    await card.waitFor();
    assert.match(await card.innerText(), /Bot 0\s+Searching the web/);
    await busy.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Edit bot" }).waitFor();
    assert.equal(await card.count(), 0);
    await page.keyboard.press("Escape");
    // The keyboard walks the faces and brings the card along.
    await page.locator(".chief").focus();
    await page.keyboard.press("ArrowDown");
    await until(
      async () => /^Scout/.test((await card.allInnerTexts()).join()),
      "no card for the keyboard",
    );
    await page.keyboard.press("End");
    assert.equal(await focused(page), "Video desk");
    await page.keyboard.press("Home");
    assert.equal(await focused(page), "Chief");
    await page.keyboard.press("Tab");
    // With names there is no card at all.
    await page.getByRole("button", { name: "Compact bot list" }).click();
    await scout.hover();
    await asleep(300);
    assert.equal(await card.count(), 0);
    // A bot whose row has a time shows it, without moving a word.
    const other = row(page, "Bot 0");
    const name = await other.locator(".row-name").boundingBox();
    assert.equal(await other.locator("time").isVisible(), false);
    await other.hover();
    assert.equal(await other.locator("time").isVisible(), true);
    assert.deepEqual(await other.locator(".row-name").boundingBox(), name);
    return page;
  },

  // The menu, and trying on a look all over the window.
  async look() {
    const page = await open(state());
    const menu = page.locator(".bot-menu:popover-open");
    const item = (name) => page.getByRole("menuitem", { name, exact: true });
    const card = page.getByRole("dialog", { name: /^Avatar and color for/ });
    const button = (name) => card.getByRole("button", { name, exact: true });
    const wear = async (id) => {
      await page.locator(`[data-placement="${id}"]`).click({ button: "right" });
      await item("Avatar and color").click();
      await card.waitFor();
    };
    // Typing goes to an item, and one that can't do anything can't be chosen.
    await row(page, "Scout").focus();
    await page.keyboard.press("Shift+F10");
    await menu.waitFor();
    await page.keyboard.type("or");
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent),
      "Organize",
    );
    await page.keyboard.press("ArrowRight");
    assert.ok(await item("Move up").isDisabled(), "the main bot is above it");
    assert.ok(await item("Move down").isEnabled());
    await page.keyboard.press("Escape");
    assert.equal(await focused(page), "Scout");

    // What the window draws for a bot, wherever it shows up.
    const drawn = () =>
      page.evaluate(() => {
        const look = (face) => {
          const svg = face?.querySelector("svg");
          return (
            svg &&
            (face.dataset.symbol ?? "") +
              [...svg.querySelectorAll("[fill]")]
                .map((el) => el.getAttribute("fill"))
                .find((c) => /^#(?!fff|000)/i.test(c))
          );
        };
        const one = (selector) => look(document.querySelector(selector));
        return {
          list: one(".chief .face"),
          title: one(".chat-name .face"),
          details: one(".profile-id .face"),
          group: one(".room-row .members .face"),
          words: getComputedStyle(document.querySelector("main"))
            .getPropertyValue("--bot-accent")
            .trim(),
        };
      });
    await asleep(900);
    const before = await drawn();
    await wear("main");
    assert.equal(
      await page.evaluate(() => document.activeElement.ariaLabel),
      "Droplet avatar",
    );
    assert.ok(await button("Save").isDisabled(), "nothing to save yet");
    assert.ok(await button("Reset").isDisabled());
    const [at, beside] = [
      await card.boundingBox(),
      await page.locator(".chief").boundingBox(),
    ];
    assert.ok(at.x >= beside.x + beside.width, "the list stays in view");
    // Every shape is there, and all of them wear the color.
    const ids = await card.locator(".portraits button").count();
    assert.ok(ids >= 20, ids + " shapes");
    await button("Mint").click();
    let now = await drawn();
    for (const place of ["list", "title", "details", "group"])
      assert.equal(now[place], "#39da99", place);
    assert.notEqual(now.words, before.words, "messages wear it too");
    await button("Bloom avatar").click();
    now = await drawn();
    for (const place of ["list", "title", "details", "group"])
      assert.match(now[place], /^1[36]#39da99$/, place);
    await picture(page, "look");
    // Looking around with it on doesn't take it off.
    await page.mouse.click(760, 400);
    assert.ok(await card.isVisible());
    await button("Reset").click();
    assert.deepEqual(await drawn(), before);
    assert.ok(await card.isVisible(), "still open after Reset");
    // The arrows walk the shapes and then the colors.
    await button("Droplet avatar").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    assert.equal(
      await button("Pebble avatar").getAttribute("aria-pressed"),
      "true",
    );
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
    assert.deepEqual(await drawn(), before, "Escape takes it off");
    assert.equal(await focused(page), "Chief");
    await wear("main");
    await button("Iris").click();
    await button("Cancel").click();
    assert.deepEqual(await drawn(), before, "so does Cancel");
    // An untouched card closes by itself.
    await wear("main");
    await page.mouse.click(760, 400);
    await card.waitFor({ state: "detached" });

    // Nothing was sent so far. Saving sends every other detail as it is.
    const sent = () =>
      page.evaluate(() =>
        window.mock.calls.filter((c) =>
          ["/identity", "/preferences"].includes(c.path),
        ),
      );
    assert.deepEqual(await sent(), []);
    await page.evaluate(() => {
      const { fetch } = window;
      const answer = (value, status = 200) =>
        new Response(JSON.stringify(value), { status });
      window.refuse = true;
      window.fetch = async (input, init) => {
        const { pathname } = new URL(String(input), location.href);
        const response = await fetch(input, init);
        if (pathname === "/preferences")
          return answer({
            name: "Scout",
            role_label: "Research",
            instructions: "Be brief.",
            engine: "codex",
          });
        if (pathname !== "/identity") return response;
        if (window.refuse) return answer({}, 409);
        const { identity } = JSON.parse(init.body);
        const { roster } = window.mock;
        window.mock.roster = {
          ...roster,
          bots: roster.bots.map((b) =>
            b.id === "scout"
              ? { ...b, avatar: identity.avatar, color: identity.color }
              : b,
          ),
        };
        window.mock.push("scout", [
          {
            seq: 9000,
            kind: "identity",
            run: "",
            value: JSON.stringify(identity),
          },
        ]);
        return answer({});
      };
    });
    await wear("scout");
    await button("Honey").click();
    await button("Save").click();
    await card.getByRole("alert").waitFor();
    assert.match(await card.getByRole("alert").innerText(), /busy or changed/);
    assert.equal(
      await button("Honey").getAttribute("aria-pressed"),
      "true",
      "a refusal loses nothing",
    );
    await page.evaluate(() => (window.refuse = false));
    await button("Save").click();
    await card.waitFor({ state: "detached" });
    const save = (await sent()).at(-1);
    assert.equal(save.bot, "scout");
    assert.deepEqual(save.body, {
      identityRevision: 7,
      identity: {
        name: "Scout",
        role_label: "Research",
        instructions: "Be brief.",
        avatar: 10,
        color: "#ffbf33",
      },
    });
    const kept = () =>
      row(page, "Scout").locator('.face [fill="#ffbf33"]').count();
    // Not back in the old color for a moment, and there to stay.
    for (let i = 0; i < 12; i++) {
      assert.ok(await kept(), "the saved color flickered");
      await asleep(50);
    }

    // A bot that is answering can be dressed, but not saved.
    await page.evaluate(() => {
      window.mock.counts.current = { b1: "running" };
    });
    await page.locator('[data-placement="b1"] .face[data-busy]').waitFor();
    await wear("b1");
    await button("Rose").click();
    assert.ok(await button("Save").isDisabled());
    await card.getByRole("status").waitFor();
    // Another page takes over, and the look with it.
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Search chats" }).waitFor();
    assert.equal(await card.count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator('[data-placement="b1"] [fill="#ff477f"]').count(),
      0,
    );

    // Unsaved details in the settings show everywhere too, while those are open.
    await page.keyboard.press("Control+,");
    const settings = page.getByRole("dialog", { name: "Bot settings" });
    await settings.getByRole("button", { name: "Change avatar" }).click();
    await settings.getByRole("button", { name: "Lagoon", exact: true }).click();
    assert.equal((await drawn()).list, "#27c5be");
    await page.keyboard.press("Escape");
    assert.deepEqual(await drawn(), before, "closing takes it off");
    await page.keyboard.press("Control+,");
    assert.equal((await drawn()).list, "#27c5be", "the draft is still there");
    await settings.getByRole("button", { name: "Discard" }).click();
    assert.deepEqual(await drawn(), before);
    return page;
  },

  // Every window size, with each shape of the list.
  async sizes() {
    const page = await open(state());
    const set = (rail, hidden) =>
      page.evaluate(
        ([rail, hidden]) => {
          localStorage.setItem("anybot.rail", rail);
          localStorage.setItem("anybot.list-hidden", hidden);
          localStorage.setItem("anybot.left-width", "380");
        },
        [String(rail), String(hidden)],
      );
    for (const [rail, hidden] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]) {
      await set(rail, hidden);
      await page.reload();
      await page.locator(".composer").waitFor();
      for (const width of [1440, 1220, 960, 901, 900, 700, 641, 640, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await asleep(60);
        const now = await page.evaluate(() => {
          const box = (s) => {
            const { x, width } = document
              .querySelector(s)
              .getBoundingClientRect();
            return { x: Math.round(x), width: Math.round(width) };
          };
          const shown = (s) =>
            !!document.querySelector(s)?.checkVisibility({
              visibilityProperty: true,
            });
          return {
            chat: box(".direct"),
            list: shown("aside.bots"),
            names: shown(".row-name"),
            back: shown(".show-list"),
            edge: shown(".divider.left"),
            beyond: document.documentElement.scrollWidth - innerWidth,
          };
        });
        const where = `${width} px, faces ${rail}, hidden ${hidden}`;
        assert.ok(now.beyond <= 0, "scrolls sideways at " + where);
        if (width <= 640) {
          // A phone has two full screens, whatever was chosen on a wide one.
          assert.deepEqual(now.chat, { x: 0, width }, where);
          assert.ok(!now.back && !now.edge && !now.list, where);
          await page.getByRole("button", { name: "Bots", exact: true }).click();
          assert.ok(
            await page.locator(".row-name").first().isVisible(),
            "no names at " + where,
          );
          await row(page, "Scout").click();
          continue;
        }
        assert.equal(now.list, !hidden, where);
        assert.equal(now.back, hidden, where);
        assert.ok(now.edge, where);
        if (hidden) assert.equal(now.chat.x, 0, where);
        else if (rail) assert.equal(now.chat.x, 88, where);
        else assert.ok(now.names && now.chat.x >= 208, where);
        if (width <= 900) assert.ok(now.chat.width >= 420, where);
        if (hidden) {
          const [button, title] = [
            await boxOf(page, ".show-list"),
            await boxOf(page, ".chat-name"),
          ];
          assert.ok(
            button.x + button.width <= title.x,
            "covers it at " + where,
          );
        }
      }
      await page.setViewportSize({ width: 1220, height: 800 });
    }
    return page;
  },
};

// The same built window in the Mac's own webview, which is never on screen and
// 760 px wide. Clicks and keys are real there. It has no pointer to move, so
// hovering and dragging are played to the page.
async function webview() {
  const dir = mkdtempSync(tmpdir() + "/sidebar-");
  let child;
  try {
    cpSync("dist", dir, { recursive: true });
    const setup = `(${controllerSource})(${JSON.stringify({
      state: state(),
      workspaceKey: "mock",
    })});
    window.problems = [];
    addEventListener("error", (e) => problems.push(e.message));
    window.wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    window.$ = (s) => document.querySelector(s);
    window.at = (s) => { const { x, y, width, height } = $(s).getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2, left: x, width }; };
    window.point = (s, type, more) => $(s).dispatchEvent(new PointerEvent(type, { bubbles: !/enter|leave/.test(type), pointerType: "mouse", ...more }));`;
    // From a file, scripts only run in place.
    const html = readFileSync(dir + "/index.html", "utf8");
    const script = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/);
    const code = readFileSync(dir + script[1], "utf8");
    writeFileSync(dir + "/setup.js", setup);
    writeFileSync(
      dir + "/index.html",
      html
        .replace(
          "<head>",
          () =>
            '<head><meta name="local-controller" content="3"><script src="setup.js"></script>',
        )
        .replace(script[0], "")
        .replace(/(href|src)="\//g, '$1="./')
        .replaceAll(" crossorigin", "")
        .replace(
          "</body>",
          () =>
            '<script type="module">' +
            code.replaceAll("</script", "<\\/script") +
            "</script></body>",
        ),
    );
    execFileSync("swiftc", ["lab/mail-editor.swift", "-o", dir + "/webview"], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    child = spawn(dir + "/webview", [dir + "/index.html"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const ask = async (command) => {
      child.stdin.write(JSON.stringify(command) + "\n");
      const { value, error } = JSON.parse((await lines.next()).value);
      if (error) throw Error(error);
      return value;
    };
    const js = (code) => ask({ js: code });
    const heard = () => js("await wait(60)");
    const key = async (code, text, ...mods) => {
      await ask({ code, text, mods });
      await heard();
    };
    const click = async (selector) => {
      const { x, y } = await js(`return at(${JSON.stringify(selector)})`);
      for (const mouse of ["down", "up"]) await ask({ mouse, x, y });
      await heard();
    };
    const is = async (code, message) =>
      until(() => js(`return !!(${code})`).catch(() => false), message, 8000);
    await is('$(".composer") && $(".chief .latest")', "the window didn't open");
    const chat = () => js('return Math.round(at(".direct").left)');
    const names = await chat();
    assert.ok(names >= 208, "names at " + names);

    // Its words, on hover and with the keys.
    assert.equal(await js('return $(".latest").textContent'), "");
    await js('point(".chief", "pointerenter")');
    await is('/^Your morning/.test($(".latest").textContent)', "no words");
    await js('point(".chief", "pointerleave")');
    await is('!$(".latest").textContent', "the words stayed");
    await js('$(".row").focus()');
    await key(126, "\uf700");
    assert.ok(await js('return document.activeElement === $(".chief")'));
    await is('$(".latest").textContent', "no words for the keyboard");

    // Both ways of folding, the shortcut, and the way back.
    await click(".fold");
    assert.equal(await chat(), 88);
    await js('point(".row", "pointerover")');
    await is('/^Scout/.test($(".peek")?.textContent)', "no card");
    if (shots) await ask({ shot: shots + "/webkit-faces.png" });
    await js('point(".row", "pointerout")');
    await is('!$(".peek")', "the card stayed");
    await click(".hide-list");
    assert.equal(await chat(), 0);
    assert.equal(
      await js('return getComputedStyle($(".chief")).visibility'),
      "hidden",
    );
    if (shots) await ask({ shot: shots + "/webkit-hidden.png" });
    await click(".show-list");
    assert.equal(await chat(), 88);
    await key(11, "b", "Meta");
    assert.equal(await chat(), 0, "the shortcut hides it");
    await key(11, "b", "Meta");
    assert.equal(await chat(), 88);
    await click(".fold");
    assert.equal(await chat(), names);

    // The edge with the keys, and a drag.
    await js('$(".divider.left").focus()');
    await key(124, "\uf703");
    assert.equal(await chat(), names + 12);
    await key(123, "\uf702");
    assert.equal(await chat(), names);
    await js(`$(".divider.left").setPointerCapture = () => {};
      point(".divider.left", "pointerdown", { button: 0, clientX: ${names} });
      point(".divider.left", "pointermove", { clientX: 300 });
      point(".divider.left", "lostpointercapture");`);
    assert.equal(await chat(), 300);

    // A look from the menu, on and off. A menu closes when the window changes
    // its size, and the drag says so a frame later.
    await js("await wait(200)");
    await js(
      `$(".chief").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 120 }))`,
    );
    await is('$(".bot-menu")', "no menu");
    await js(
      `[...document.querySelectorAll(".bot-menu [role=menuitem]")].find((b) => b.textContent === "Avatar and color").click()`,
    );
    await is('$(".bot-look")?.matches(":popover-open")', "no card for a look");
    await click('.bot-look [aria-label="Mint"]');
    const mint = `$(".chief .face [fill='#39da99' i]")`;
    await is(mint, "the list doesn't wear it");
    if (shots) await ask({ shot: shots + "/webkit-look.png" });
    await key(53, "\u001b");
    await is('!$(".bot-look")', "Escape didn't close it");
    assert.equal(await js(`return !!${mint}`), false);
    assert.deepEqual(await js("return problems"), []);
  } finally {
    child?.stdin.end();
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}

const only = process.env.ONLY?.split(",");
const wanted = Object.entries(parts).filter(([n]) => !only || only.includes(n));
// The gaze is timed, so it has the computer to itself.
const timed = wanted.filter(([name]) => name === "gaze");
const rest = wanted.filter(([name]) => name !== "gaze");
if (process.platform === "darwin" && (!only || only.includes("webview")))
  rest.push(["webview", webview]);
let failed = 0;
async function run([name, part]) {
  const began = Date.now();
  try {
    const page = await part();
    if (!page) return console.log(name + " passed");
    assert.deepEqual(page.problems, []);
    assert.deepEqual(
      (await page.evaluate(() => window.mock.unknown)).filter(
        (call) => !/^\/(identity|preferences|speech)/.test(call),
      ),
      [],
    );
    await page.context().close();
    console.log(
      `${name} passed in ${((Date.now() - began) / 1000).toFixed(1)} s`,
    );
  } catch (error) {
    failed++;
    console.error(name + " failed\n", error);
  }
}
try {
  for (const one of timed) await run(one);
  await Promise.all(rest.map(run));
} finally {
  await browser.close();
}
process.exitCode = failed ? 1 : 0;
