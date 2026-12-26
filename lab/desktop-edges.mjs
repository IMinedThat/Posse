import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  conversations,
  database,
  emit,
  mockComputer,
  roster,
  schedules,
  seed,
} from "./design-fixture.mjs";

// The unusual cases: longest names, nothing scheduled, no computer, a missing
// model, larger text, every window size, and hands that use keys or a finger.
const long = "Quarterly Regulatory Correspondence Desk";
const sizes = [
  [2000, 1380],
  [1440, 900],
  [1220, 800],
  [1060, 720],
  [390, 844],
];
export async function edges({
  browser,
  page,
  click,
  request,
  path,
  start,
  stop,
}) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const out = process.env.FLOW_OUT && ".lab/" + process.env.FLOW_OUT;
  if (out) mkdirSync(out, { recursive: true });
  const shot = (name, target = page) =>
    out &&
    target.screenshot({
      path: out + "/edge-" + name + ".png",
      animations: "disabled",
    });
  let db = await database(path);
  const problems = [];
  const inspect = async (where, target = page) => {
    await target.waitForTimeout(250);
    for (const problem of await target.evaluate(clipped))
      problems.push(where + ": " + problem);
  };
  try {
    // Nothing scheduled and no computer leave no empty headings behind.
    const guest = await mockComputer(page, { local: false });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.locator(".welcome").waitFor();
    await page.waitForTimeout(600);
    assert.equal(await page.getByText("Scheduled", { exact: true }).count(), 0);
    assert.equal(await page.locator(".screen-toggle").count(), 0);
    assert.equal(
      await page.getByRole("button", { name: /’s screen$/ }).count(),
      0,
    );
    await inspect("New owner");
    await shot("no-computer");

    guest.local = true;
    const ids = await roster(request);
    await conversations(db, ids);
    await schedules(request, [
      "Reconcile the quarterly correspondence register",
      "Month end",
    ]);
    await db.query(
      "UPDATE bots SET name=$1,role_label=$2 WHERE id=(SELECT bot FROM conversations WHERE id=$3)",
      [long, "Reviews every regulator letter before it leaves", ids[0]],
    );
    await db.query("UPDATE bots SET category=$1 WHERE category='Studio'", [
      "Regional operations and logistics",
    ]);
    await seed(
      db,
      ids[0],
      "Look at https://example.com/" + "a-very-long-path-segment/".repeat(6),
      "`" + "unbroken_identifier_".repeat(9) + "` is in the register.",
      5,
    );
    const review = await seed(
      db,
      ids[0],
      "/save " + "Register the correspondence. ".repeat(9),
      "",
      6,
      "review",
    );
    await emit(db, review, "review", "Register the correspondence. ".repeat(9));
    await page.reload();
    await page.locator(".turn").nth(3).waitFor();
    const row = page.locator('.row[title="' + long + '"]');

    for (const text of ["Default", "Large"]) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await click("Settings");
      await page.locator('[data-page="Chats"]').click();
      await page.getByLabel("Message size").selectOption(text);
      await click("Close");
      for (const [width, height] of sizes) {
        const where = text + " text at " + width;
        await page.setViewportSize({ width, height });
        await page.reload();
        await page.locator(".composer").waitFor();
        if (width < 700) await click("Bots");
        await inspect(where + " roster");
        await row.click();
        await page.getByText("Allow once").waitFor();
        await inspect(where + " chat");
        await shot(text.toLowerCase() + "-" + width);
        if (!(await page.locator(".details").count()))
          if (width < 640) await page.locator("button.chat-name").click();
          else await click("Show details");
        await page.locator(".details").waitFor();
        await inspect(where + " Activity");
        await click("Library");
        await inspect(where + " Library");
        await click("Bot settings");
        await inspect(where + " Bot settings");
        await page.keyboard.press("Escape");
        await click("Activity");
        if (width < 700) await click("Hide details");
      }
    }
    // Browser text zoom, as an owner with low vision would set it.
    await page.setViewportSize({ width: 960, height: 720 });
    await page.evaluate(() => (document.documentElement.style.zoom = "1.25"));
    await inspect("Zoomed chat");
    await shot("zoom");
    await page.evaluate(() => (document.documentElement.style.zoom = ""));

    // With nothing to answer, the chat stays readable and offers one way on.
    await page.setViewportSize({ width: 1440, height: 900 });
    const restart = async (none) => {
      await db.end().catch(() => {});
      await stop();
      if (none) process.env.TEST_NO_LOCAL = "1";
      else delete process.env.TEST_NO_LOCAL;
      await start();
      db = await database(path);
      await page.reload();
      await page.locator('.row[title="Penny Finance"]').click();
    };
    await restart(true);
    const missing = page.getByRole("button", {
      name: "Connect ChatGPT or Claude to start",
    });
    await missing.waitFor();
    assert.equal(await page.locator(".turn .reply").count(), 1);
    await inspect("Missing model");
    await shot("missing-model");
    await missing.click();
    const setup = page.getByRole("region", { name: "Set up Posse" });
    await setup.getByRole("heading", { name: "Choose your AI" }).waitFor();
    await inspect("Setup");
    await setup.getByRole("button", { name: "Set up later" }).click();
    await setup.waitFor({ state: "detached" });
    await page.locator(".model-chip").click();
    const menu = page.getByRole("dialog", { name: "Choose a model" });
    await menu.waitFor();
    await inspect("Model menu");
    await shot("model-menu");
    await menu.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("heading", { name: "Accounts" }).waitFor();
    await inspect("Accounts");
    await shot("accounts");
    await page.keyboard.press("Escape");
    await restart(false);
    await page.getByLabel("Message Penny Finance").waitFor();

    await keyboard(page, click);
    await touch({ browser, path, inspect, shot, ids });
    assert.deepEqual(problems, []);
  } catch (e) {
    await shot("failed");
    if (problems.length) console.error(problems.join("\n"));
    throw e;
  } finally {
    await db.end().catch(() => {});
  }
  assert.deepEqual(errors, []);
  console.log(
    "Long names, empty groups, missing model, five sizes, larger text, keyboard and touch passed",
  );
}

// Controls that run off the window, or text cut without an ellipsis.
function clipped() {
  const found = [];
  const name = (el) =>
    (
      el.getAttribute("aria-label") ||
      el.textContent.trim() ||
      el.placeholder ||
      el.tagName
    ).slice(0, 50);
  if (document.documentElement.scrollWidth > innerWidth + 1)
    found.push("the page scrolls sideways");
  for (const el of document.querySelectorAll(
    "button, input, select, textarea, a, [role=switch], summary",
  )) {
    if (
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      continue;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    // Off-canvas panes on a phone are inert until they open.
    if (el.closest("[inert]")) continue;
    const scroller = (() => {
      // A pane doesn't clip something positioned against an outer box.
      let free = /absolute|fixed/.test(getComputedStyle(el).position);
      for (let p = el.parentElement; p; p = p.parentElement) {
        const { overflowX, position } = getComputedStyle(p);
        if (free && position === "static") continue;
        if (/auto|scroll/.test(overflowX)) return p;
        free = /absolute|fixed/.test(position);
      }
    })();
    const inside = box.right > 0 && box.left < innerWidth;
    if (inside && !scroller && (box.left < -1 || box.right > innerWidth + 1))
      found.push('"' + name(el) + '" runs off the window');
    if (scroller) {
      const edge = scroller.getBoundingClientRect();
      if (box.right > edge.right + 2 || box.left < edge.left - 2)
        if (scroller.scrollWidth <= scroller.clientWidth + 1)
          found.push('"' + name(el) + '" is cut by its pane');
    }
    const style = getComputedStyle(el);
    if (
      el.tagName === "BUTTON" &&
      el.scrollWidth > el.clientWidth + 2 &&
      /hidden|clip/.test(style.overflowX) &&
      style.textOverflow !== "ellipsis"
    )
      found.push('"' + name(el) + '" loses part of its label');
  }
  return [...new Set(found)];
}

const focused = (page) =>
  page.evaluate(async () => {
    const el = document.activeElement;
    if (!el || el === document.body) return;
    // Controls that fade in on focus are judged once they have arrived.
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => {})),
    );
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    // These controls sit inside a visible shell that draws the ring for them.
    const shell = el.closest(".composer, .search, .recent-filter");
    const seen = el.matches(".recent-filter select") ? shell : el;
    return {
      name:
        el.getAttribute("aria-label") ||
        el.placeholder ||
        el.textContent.trim().slice(0, 40),
      pane: el.closest("dialog, [role=dialog]")
        ? "dialog"
        : el.closest(".details")
          ? "details"
          : el.closest(".composer")
            ? "composer"
            : el.closest(".direct")
              ? "chat"
              : "roster",
      shown:
        box.width > 0 &&
        box.right > 0 &&
        box.left < innerWidth &&
        box.bottom > 0 &&
        box.top < innerHeight &&
        seen.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }),
      ring:
        style.outlineStyle !== "none" ||
        !!shell ||
        style.boxShadow !== "none" ||
        el.tagName === "TEXTAREA",
    };
  });

// Reach every pane, open and leave a nested page, and never lose the place.
async function keyboard(page, click) {
  await page.locator(".chief").click();
  await page.locator(".turn").nth(3).waitFor();
  if (!(await page.locator(".details").count())) await click("Show details");
  await page.evaluate(() => {
    document.activeElement?.blur();
    getSelection().removeAllRanges();
  });
  const panes = new Set();
  const hidden = [];
  let first;
  for (let i = 0; i < 140; i++) {
    await page.keyboard.press("Tab");
    const at = await focused(page);
    if (!at) continue;
    panes.add(at.pane);
    if (!at.shown || !at.ring)
      hidden.push(at.pane + " “" + at.name + "” " + JSON.stringify(at));
    first ??= at.name;
    if (i > 30 && at.name === first && panes.size > 3) break;
  }
  assert.deepEqual(hidden, [], "Focus stays visible");
  assert.deepEqual([...panes].sort(), [
    "chat",
    "composer",
    "details",
    "roster",
  ]);

  const settings = page.getByRole("button", { name: "Bot settings" }).last();
  await settings.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "Bot settings" }).waitFor();
  await page.locator('[data-page="Model"]').focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "Model", exact: true }).waitFor();
  // Tab stays inside the open page.
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    assert.equal((await focused(page))?.pane, "dialog");
  }
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Bot settings" }).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset.page),
    "Model",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal((await focused(page))?.name, "Bot settings");

  // Menus open from the keyboard, step into a group and hand focus back.
  const bot = page.locator('.row[title="Iris Inbox"]');
  await bot.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.locator(".bot-menu:popover-open");
  await menu.waitFor();
  await page.keyboard.type("or");
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    "Organize",
  );
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menuitem", { name: "Move up" }).waitFor();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" }).catch(() => {});
  assert.equal(await menu.count(), 0);
  assert.equal(
    await page.evaluate(() => document.activeElement?.title),
    "Iris Inbox",
  );
}

// A finger has no hover. Everything it needs is already on the screen.
async function touch({ browser, path, inspect, shot, ids }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    await mockComputer(page);
    await page.goto(pathToFileURL(path + "open.html").href);
    await page.locator(".turn").nth(3).waitFor();
    const actions = page.locator(".response-actions").last();
    assert.equal(
      await actions.evaluate((el) =>
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      ),
      true,
      "Reply actions need no hover",
    );
    const edges = await page.evaluate(() => {
      const last = [...document.querySelectorAll(".response")].at(-1);
      return [...last.children].map((el) => el.getBoundingClientRect().left);
    });
    assert.equal(edges[0], edges[1], "Actions line up under their reply");
    await actions.getByRole("button", { name: "More reply actions" }).tap();
    await page.getByRole("menuitem", { name: "Pin reply" }).waitFor();
    await page.keyboard.press("Escape");
    await inspect("Touch chat", page);
    await shot("touch", page);
    await page.getByRole("button", { name: "Bots", exact: true }).tap();
    const row = page.locator('.row[title="Quill Writer"]');
    await row.scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await inspect("Touch roster", page);
    await row.tap();
    await page.getByLabel("Message Quill Writer").waitFor();
    // Targets a fingertip can hit without landing on a neighbour.
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("header button, .composer button")]
        .filter((el) => el.checkVisibility())
        .map((el) => [
          el.getAttribute("aria-label") || el.textContent,
          el.getBoundingClientRect(),
        ])
        .filter(([, box]) => box.width < 24 || box.height < 24)
        .map(([name]) => name),
    );
    assert.deepEqual(small, [], "Touch targets are at least 24 px");
    // A stream that stays away says so in full, below the name.
    await page.route("**/events*", (route) => route.abort());
    await page.getByRole("button", { name: "Bots", exact: true }).tap();
    await page.locator('.row[title="Iris Inbox"]').tap();
    const status = page.locator("header .model[data-offline]");
    await status.waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(
      await status.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const name = document.querySelector(".chat-name");
        return {
          text: el.textContent,
          whole: el.scrollWidth <= el.clientWidth,
          clear: box.top >= name.getBoundingClientRect().bottom,
          tall: box.height >= 24,
        };
      }),
      { text: "Reconnecting…", whole: true, clear: true, tall: true },
    );
    await inspect("Touch offline", page);
    await shot("touch-offline", page);
    assert.ok(ids.length);
  } catch (e) {
    await shot("touch-failed", page);
    throw e;
  } finally {
    await context.close();
  }
}
