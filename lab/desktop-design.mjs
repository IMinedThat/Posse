import { checkPortrait, recordGaze, sampleMotion } from "./portrait-check.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import {
  conversations,
  database,
  mockComputer,
  roster,
  schedules,
} from "./design-fixture.mjs";

// Controller-backed disposable workspace. Seed deterministic visual content
// in this test database alone, without inference, external connections or saved messages.
export async function design({ page, click, request, path }) {
  const out =
    ".lab/" +
    (process.env.DESIGN_BASELINE ? "approved/before" : "approved/after");
  mkdirSync(out, { recursive: true });
  if (!process.env.DESIGN_BASELINE) {
    await page.locator(".welcome .face").waitFor();
    assert.equal(await page.locator(".profile-id").isVisible(), false);
    await sampleMotion(page, false);
    await sampleMotion(page, true);
  }
  const ids = await roster(request);
  const db = await database(path);
  try {
    await conversations(db, ids);
    await schedules(request);
  } finally {
    await db.end();
  }
  await mockComputer(page);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.reload();
  await page.locator(".turn").nth(3).waitFor();
  await page.getByText("Atlas Research", { exact: false }).first().waitFor();
  const shot = async (name, width, height) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(360);
    await page.screenshot({
      path: out + "/" + name + ".png",
      animations: "disabled",
    });
    const metrics = await page.evaluate(() => {
      const box = (s) => document.querySelector(s)?.getBoundingClientRect();
      return {
        viewport: innerWidth,
        scroll: document.documentElement.scrollWidth,
        roster: box("aside")?.width,
        panel: box(".details")?.width,
        composer: box(".composer")?.bottom,
      };
    });
    console.log(name, metrics);
    assert(metrics.scroll <= width && metrics.composer <= height + 1);
  };
  await page.locator(".schedule-line").nth(2).waitFor();
  await page.locator(".row[data-update]").first().waitFor();
  await page.waitForTimeout(1800);
  await shot("activity", 1440, 994);
  if (!process.env.DESIGN_BASELINE) {
    const chief = page.locator(".chief");
    const action = (name) => page.getByRole("menuitem", { name, exact: true });
    await chief.click({ button: "right" });
    await action("Edit bot").waitFor();
    // The main bot is replaced first, never deleted from its own menu.
    assert.equal(await action("Delete bot").count(), 0);
    await action("Replace main bot…").waitFor();
    await page.keyboard.press("Escape");
    const atlas = page.locator('.row[title="Atlas Research"]');
    await atlas.click({ button: "right" });
    await action("Delete bot").waitFor();
    await page.screenshot({ path: out + "/bot-menu.png" });
    await action("Edit bot").click();
    await page.locator('.identity input[value="Atlas Research"]').waitFor();
    await click("Crown avatar");
    await page.waitForTimeout(240);
    await page.screenshot({ path: out + "/avatar-picker.png" });
    await click("Save changes");
    await page.getByText(/^Saved/).waitFor();
    await click("Close");
    await page.locator('.row[title="Atlas Research"] [data-symbol]').waitFor();
    const last = page.locator('.row[title="Echo Meetings"]');
    await last.focus();
    await last.press("Shift+F10");
    await action("Delete bot").click();
    await click("Cancel");
    await last.click({ button: "right" });
    await action("Delete bot").click();
    await click("Delete bot");
    await last.waitFor({ state: "detached", timeout: 5000 });
    assert.equal(
      (await request("/bots?conversation=main", { op: "delete" })).status,
      409,
    );
    const listed = await (await request("/bots", { op: "list" })).json();
    assert(!listed.bots.some((b) => b.id === ids.at(-1)));
    assert.ok(
      [10, 13].includes(listed.bots.find((b) => b.id === ids[0]).avatar),
    );
    await chief.click();
    await sampleMotion(page, false);
    await sampleMotion(page, true);
    if (process.env.RECORD_GAZE) await recordGaze(page, out);
    await checkPortrait(page, ".profile-id .face", out);
    await checkPortrait(page, ".chief .face");
    await checkPortrait(page, ".row .face");
    await click("More unreads");
    assert(await page.locator(".roster").evaluate((el) => el.scrollTop > 0));
    await checkPortrait(page, ".roster .row:focus .face");
    await page.locator(".roster").evaluate((el) => (el.scrollTop = 0));
    await click("Show all 4");
    await page
      .getByRole("button", { name: /^Morning brief/ })
      .first()
      .click();
    await page.getByLabel("What should I do?").fill("/unsupported");
    await click("Save");
    await page.locator(".editor [role=alert]").waitFor();
    assert.equal(
      await page.getByLabel("What should I do?").inputValue(),
      "/unsupported",
    );
    await page.keyboard.press("Escape");
    await page.locator(".profile-id").waitFor();
    await click("Settings");
    await click("About");
    await clickLicense(page);
    await page.keyboard.press("Escape");
    await page.locator(".account-link").waitFor();
  }
  await click("Hide details");
  await page.mouse.move(600, 680);
  await shot("chat", 1440, 826);
  await click("Show details");
  await click("Settings");
  await shot("settings", 1440, 818);
  await page.getByText("Light", { exact: true }).click();
  await click("Close");
  await shot("light", 1440, 900);
  await click("Settings");
  await page.getByText("Dark", { exact: true }).click();
  await click("Close");
  await shot("compact", 1060, 720);
  await shot("standard", 1220, 800);
  if (!process.env.DESIGN_BASELINE) {
    await page.setViewportSize({ width: 1060, height: 550 });
    const thread = page.locator(".direct article");
    // With the wheel, as a person would. A resize alone is not reading.
    await thread.hover();
    const above = await thread.evaluate((el) => el.scrollTop - 80);
    await page.mouse.wheel(0, -above);
    await page.waitForFunction(
      () =>
        Math.abs(document.querySelector(".direct article").scrollTop - 80) < 2,
    );
    await page.getByRole("button", { name: /Jump to latest/ }).waitFor();
    const before = (await page.locator(".turn").first().boundingBox()).y;
    const divider = page.getByRole("separator", { name: "Bot list width" });
    await divider.press("ArrowRight");
    await page.waitForTimeout(200);
    assert(
      Math.abs((await page.locator(".turn").first().boundingBox()).y - before) <
        3,
      "retained reading position",
    );
    await divider.press("Home");
    await page.getByRole("button", { name: /Jump to latest/ }).click();
    await page
      .getByRole("button", { name: /Jump to latest/ })
      .waitFor({ state: "hidden" });
  }
  await click("Hide details");
  await shot("mobile", 390, 844);
  if (!process.env.DESIGN_BASELINE) {
    await click("Bots");
    await click("Settings");
    await shot("mobile-settings", 390, 844);
    await click("Close");
    await page.locator(".chief").click();
    await page.setViewportSize({ width: 1220, height: 800 });
    await click("Show details");
    const count = async () => page.locator(".details .desktop-tile").count();
    for (let i = 0; i < 10; i++) {
      await page
        .locator(i % 2 ? ".chief" : ".row")
        .first()
        .click();
      await click("Library");
      assert.equal(await count(), 0);
      await click("Activity");
      assert.equal(await count(), 1);
      const bot = i % 2 ? "Chief of Staff" : "AI Scout";
      assert.equal(await page.locator(".profile-id b").innerText(), bot);
      assert.equal(
        await page.locator(".desktop-tile").getAttribute("aria-label"),
        bot + "’s screen",
      );
    }
    const custom = page.locator(".row").nth(1);
    const title = await custom.getAttribute("title");
    await custom.click();
    assert.equal(await count(), 1);
    assert.equal(
      await page.locator(".details .desktop-tile").getAttribute("aria-label"),
      title + "’s screen",
    );
    await checkPortrait(page, ".profile-id .face");
    await page.locator(".chief").click();
    await click("Bot settings");
    await page.getByText("Chat appearance", { exact: true }).click();
    await click("Pine chat");
    const picture = await page.locator(".chief").screenshot();
    await page
      .locator(".chat-appearance input[type=file]")
      .first()
      .setInputFiles({
        name: "portrait.png",
        mimeType: "image/png",
        buffer: picture,
      });
    await page.getByLabel("Zoom", { exact: true }).fill("2");
    await click("Save appearance");
    await page.locator(".chief .face img").waitFor();
    await page.reload();
    await page.locator(".chief .face img").waitFor();
    assert.equal(
      await page
        .locator(".direct")
        .evaluate((n) => n.style.getPropertyValue("--mine")),
      "#22665d",
    );
    await click("Bot settings");
    await page.getByText("Chat appearance", { exact: true }).click();
    await click("Reset appearance");
    await click("Save appearance");
    await page.locator(".chief .face img").waitFor({ state: "detached" });
    await click("Go back");
    await page.locator('[data-page="Chat appearance"]:focus').waitFor();
    await page.locator('[data-page="Model"]').click();
    await page.getByLabel("Model for Chief of Staff").waitFor();
    await page.keyboard.press("Escape");
    await page.locator('[data-page="Model"]:focus').waitFor();
    await page.locator('[data-page="More settings"]').click();
    await page.getByRole("button", { name: "Sandbox", exact: true }).waitFor();
    await click("Go back");
    const notifications = page.getByRole("switch", {
      name: "Notifications for this bot",
    });
    await notifications.click();
    assert.equal(await notifications.getAttribute("aria-checked"), "false");
    await click("Change avatar");
    const choices = page.locator(".portraits button");
    assert.ok([20, 23].includes(await choices.count()));
    for (const choice of await choices.all()) {
      await choice.click();
      assert.equal(await choice.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator(".hero-portrait svg").count(), 1);
    }
    await click("Close");
    await page.locator(".chief .face[data-mono]").waitFor();
    await click("Settings");
    await click("Chats");
    await page.getByLabel("Message size").selectOption("Large");
    await page.getByRole("switch", { name: "Enter sends a message" }).click();
    await click("Close");
    await page.reload();
    await page.locator("main[data-size=Large][data-enter=false]").waitFor();
    await click("Bot settings");
    assert.equal(await notifications.getAttribute("aria-checked"), "false");
    await click("Close");
    await page.locator(".row").first().click();
    await click("Bot settings");
    assert.equal(await notifications.getAttribute("aria-checked"), "true");
    await click("Close");
    await page.locator(".chief").click();
    await click("Marketplace");
    await page
      .locator(".connection", { hasText: "Workspace clock" })
      .first()
      .click();
    await page.getByLabel("All current and future bots").waitFor();
    await page.keyboard.press("Escape");
    await page.getByPlaceholder("Find integrations").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.locator(".account-link").focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Settings", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByPlaceholder("Search settings").waitFor();
    await page.keyboard.press("Escape");
    assert(
      await page.locator(".account-link:focus").count(),
      "restore keyboard focus",
    );
    console.log(
      "Passed bot switching, ten tab cycles, picker, preference persistence and nested navigation",
    );
  }
  assert.deepEqual(errors, []);
}

async function clickLicense(page) {
  await page.getByText("Open source licenses", { exact: true }).click();
  await page.locator(".notices pre", { hasText: "@meowsora/bloub" }).waitFor();
}
