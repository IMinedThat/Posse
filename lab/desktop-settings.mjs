import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import {
  conversations,
  database,
  emit,
  mockComputer,
  roster,
  seed,
} from "./design-fixture.mjs";

// Getting into a setting, changing it and coming back to the same place.
export async function settings({ page, click, request, path }) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const ids = await roster(request);
  const db = await database(path);
  const out = process.env.FLOW_OUT && ".lab/" + process.env.FLOW_OUT;
  if (out) mkdirSync(out, { recursive: true });
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(250);
    await page.screenshot({
      path: out + "/settings-" + name + ".png",
      animations: "disabled",
    });
  };
  const dialog = page.getByRole("dialog");
  const row = (name) => page.locator('[data-page="' + name + '"]');
  const list = async () =>
    (await (await request("/bots", { op: "list" })).json()).bots;
  const fits = async (where) =>
    assert(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      where + " fits its panel",
    );
  try {
    await conversations(db, ids);
    await emit(
      db,
      await seed(db, "main", "/save Launch is on Friday", "", 1, "saved"),
      "saved",
      "Launch is on Friday",
    );
    await mockComputer(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.locator(".turn").nth(3).waitFor();

    // Every deeper page comes back to the row that opened it.
    await click("Bot settings");
    for (const [name, deeper] of [
      ["Memory", []],
      ["Chat appearance", []],
      ["Speaking voice", []],
      ["Model", ["Usage"]],
      ["More settings", ["Template & history", "Sandbox", "Marketplace"]],
    ]) {
      await row(name).click();
      await page.getByRole("dialog", { name, exact: true }).waitFor();
      await fits(name);
      await shot(name.toLowerCase().replaceAll(" ", "-"));
      for (const inner of deeper) {
        await row(inner).click();
        await page.getByRole("dialog", { name: inner, exact: true }).waitFor();
        await page.waitForTimeout(150);
        await fits(inner);
        await shot(inner.toLowerCase().replace(/\W+/g, "-"));
        await click("Go back");
        await page.locator('[data-page="' + inner + '"]:focus').waitFor();
      }
      await page.keyboard.press("Escape");
      await page.locator('[data-page="' + name + '"]:focus').waitFor();
    }

    // Unsaved details stay with their own bot and never reach another one.
    const name = page.getByLabel("Name", { exact: true });
    const role = page.getByLabel("Role (optional)");
    await role.fill("Coordinator");
    await row("Model").click();
    await click("Go back");
    assert.equal(await role.inputValue(), "Coordinator");
    await click("Close");
    await page.locator('.row[title="Atlas Research"]').click();
    await click("Bot settings");
    assert.equal(await name.inputValue(), "Atlas Research");
    assert.equal(await role.inputValue(), "");
    assert.equal(
      await page.getByRole("button", { name: "Save changes" }).count(),
      0,
    );

    // Look and order are presentation. The engine and model stay put.
    const profile = async () =>
      (
        await db.query(
          "SELECT bots.id,engine,model,auto_model,auth,generation FROM bots JOIN conversations ON bot=bots.id ORDER BY bots.id",
        )
      ).rows;
    const before = await profile();
    await click("Change avatar");
    await click("Cactus avatar");
    await click("Lagoon");
    await shot("avatar");
    await click("Save changes");
    await page.getByText(/^Saved/).waitFor();
    await click("Close");
    await page.locator('.row[title="Atlas Research"]').click({
      button: "right",
    });
    await page.getByRole("menuitem", { name: "Organize" }).click();
    await page.getByRole("menuitem", { name: "Move down" }).click();
    await page.getByText("Bot moved").waitFor();
    const atlas = (await list()).find((b) => b.id === ids[0]);
    assert.ok([12, 15].includes(atlas.avatar));
    assert.deepEqual(await profile(), before);

    // A working bot says what deleting it will do. Nothing is blocked silently.
    const work = await seed(db, ids[1], "Check totals", "", 5, "running");
    await page.locator('.row[title="Penny Finance"]').click({
      button: "right",
    });
    await page.getByRole("menuitem", { name: "Delete bot" }).click();
    await dialog
      .getByText(/also stops its current reply|active work first/)
      .waitFor();
    await shot("delete-active");
    await click("Cancel");
    await db.query("UPDATE runs SET status='done' WHERE id=$1", [work]);

    // A copy with an update channel. The channel itself has its own checks.
    const asked = [];
    let update = {
      available: true,
      auto: true,
      state: "ready",
      version: "9.9.9-beta.1",
      percent: 0,
      manual: false,
    };
    await page.route("**/updates", (route) => {
      const input = route.request().postDataJSON();
      if (input.op !== "status") asked.push(input);
      if (input.op === "automatic") update.auto = input.on;
      return input.op === "restart"
        ? route.fulfill({ status: 423, json: {} })
        : route.fulfill({ json: update });
    });
    await page.reload();
    const pill = page.locator(".update-ready");
    await pill.getByText("Update ready").waitFor();
    await shot("update-ready");
    await pill.getByRole("button", { name: "Restart" }).click();
    await pill.getByText(/A bot is still working/).waitFor();
    await shot("update-busy");
    await click("Settings");
    await click("About");
    const line = page.locator(".update-row");
    await line.getByText(/9\.9\.9-beta\.1 is ready/).waitFor();
    await shot("update-about");
    await page.getByRole("switch", { name: "Update automatically" }).click();
    await page
      .locator('[role="switch"][aria-checked="false"]', {
        hasText: "Update automatically",
      })
      .waitFor();
    for (const [change, words] of [
      [{ manual: true }, /can’t replace itself/],
      [{ manual: false, state: "downloading", percent: 43 }, /43%/],
      [{ state: "failed" }, /Couldn’t get the update/],
      [{ state: "current", checked: 1 }, /newest version/],
      [{ checked: undefined }, /only looks for a new version when you ask/],
    ]) {
      update = { ...update, ...change };
      await click("General");
      await click("About");
      await line.getByText(words).waitFor();
      await shot(
        "update-" + (change.state ?? (change.manual ? "manual" : "off")),
      );
    }
    await line.getByRole("button", { name: "Check now" }).click();
    await page.waitForTimeout(200);
    assert.deepEqual(asked, [
      { op: "restart" },
      { op: "automatic", on: false },
      { op: "check" },
    ]);
    await fits("Updates");
    await page.unroute("**/updates");
    // A reload opens the last chat again, which was another bot's.
    await page.reload();
    await page.locator(".chief").click();
    await page.locator(".turn").nth(3).waitFor();
    assert.equal(await pill.count(), 0, "a checkout has nothing to update");

    // Seven places, with the rest one row or one search away.
    await click("Settings");
    const nav = page.locator(".preferences nav button");
    assert.deepEqual(await nav.allTextContents(), [
      "General",
      "Accounts",
      "Permissions",
      "Vault",
      "Computer",
      "Usage",
      "About",
    ]);
    for (const section of [
      "Chats",
      "Bots",
      "Connectors",
      "Notifications",
      "Devices",
      "Shortcuts",
    ]) {
      await row(section).click();
      await page
        .getByRole("heading", { name: new RegExp(section + "$") })
        .waitFor();
      await shot(section.toLowerCase());
      await click("Back to General");
      await page.locator('[data-page="' + section + '"]:focus').waitFor();
    }
    await page.getByPlaceholder("Search settings").fill("pair");
    await page
      .locator(".preferences nav")
      .getByRole("button", { name: "Devices" })
      .click();
    await page.getByText("Paired devices").waitFor();
    await click("Usage");
    assert.equal(await page.getByLabel("Usage scope").inputValue(), "all");
    await page.getByText(/Based on retained runs with known rates/).waitFor();
    await shot("usage");
    await click("About");
    await page.getByText(/^Version /).waitFor();
    await shot("about");
    await click("General");
    await row("Connectors").click();
    await click("Manage connectors");
    await page.getByPlaceholder("Find integrations").waitFor();
    await click("Go back");
    await page.getByRole("heading", { name: /Connectors$/ }).waitFor();
    await click("Close");

    // Outputs first. A saved note leads back to the message it came from.
    await page.locator(".chief").click();
    await click("Library");
    await shot("library");
    assert.equal(
      await page.getByRole("button", { name: "Manage integrations" }).count(),
      0,
    );
    await page.locator(".profile .entry", { hasText: "Friday" }).click();
    await page
      .locator(".turn.task-focus", { hasText: "Launch is on Friday" })
      .waitFor();

    // Phone width and large text.
    await page.setViewportSize({ width: 390, height: 844 });
    // The details step aside by themselves in a narrow window.
    await page
      .getByRole("button", { name: "Hide details" })
      .waitFor({ state: "detached" });
    await click("More");
    await page.getByRole("menuitem", { name: "Details" }).click();
    await click("Bot settings");
    await fits("Bot settings on a phone");
    await shot("phone");
    await click("Close");
    assert.deepEqual(errors, []);
    console.log(
      "Settings pages, focus return, per-bot drafts, unchanged models, deletion and library links passed",
    );
  } finally {
    await db.end();
  }
}
