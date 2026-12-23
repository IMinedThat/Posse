import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// What someone sees in a workspace nobody has used, and how the main bot is kept.
export async function firstRun({ page, click, request, start, stop }) {
  const list = async () =>
    await (await request("/bots", { op: "list" })).json();
  const act = async (id, op, extra = {}) => {
    const roster = await list();
    const b = [...roster.bots, ...roster.inactive].find((b) => b.id === id);
    return (
      await request("/bots?conversation=" + id, {
        op,
        layout: roster.revision,
        generation: b.generation,
        revision: ["feature", "move", "undoMove"].includes(op)
          ? roster.revision
          : b.identity_revision,
        ...extra,
      })
    ).status;
  };
  const create = async (name) =>
    (
      await (
        await request("/bots", {
          op: "create",
          name,
          avatar: 7,
          category: "My bots",
        })
      ).json()
    ).id;
  const tile = (id) => page.locator('.chief[data-placement="' + id + '"]');
  const row = (id) => page.locator('.row[data-placement="' + id + '"]');
  const item = (name) => page.getByRole("menuitem", { name, exact: true });

  const fresh = await list();
  assert.deepEqual(
    fresh.bots.map((b) => b.name),
    ["Chief of Staff"],
  );
  assert.deepEqual(fresh.inactive, []);
  assert.equal(fresh.featured, "main");
  assert.equal(fresh.welcome, true);
  const card = page.getByRole("form", { name: "Meet your main bot" });
  await card.waitFor();
  await page.getByText(/ready to chat using the model on this/).waitFor();
  // The card never blocks the message box.
  const box = page.locator(".composer textarea");
  await box.fill("Still works");
  assert.equal(await box.inputValue(), "Still works");
  await box.fill("");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.screenshot({ path: ".lab/first-run-dark.png" });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.evaluate(() =>
    localStorage.setItem("personal-ai.appearance", "System"),
  );
  await page.setViewportSize({ width: 390, height: 640 });
  await page.reload();
  await card.waitFor();
  await page.screenshot({ path: ".lab/first-run-phone.png" });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await card.getByLabel("Name").fill("Juniper");
  await card.getByRole("button", { name: "Save" }).click();
  await card.waitFor({ state: "detached" });
  await tile("main").getByText("Juniper").waitFor();
  assert.equal((await list()).welcome, false);
  await stop();
  await start();
  await page.reload();
  await tile("main").getByText("Juniper").waitFor();
  assert.equal((await list()).bots.length, 1);
  assert.equal(await card.count(), 0);
  console.log("One starter, optional welcome, rename and restart passed");

  // The main bot offers Replace and never Delete.
  await tile("main").click({ button: "right" });
  await item("Replace main bot…").waitFor();
  assert.equal(await item("Delete bot").count(), 0);
  await item("Replace main bot…").click();
  await page.getByText(/is your only bot/).waitFor();
  await click("Close");
  assert.equal(await act("main", "trash"), 424);
  const writer = await create("Writer"),
    helper = await create("Helper");
  assert.equal((await list()).featured, "main");
  assert.equal(await act("main", "trash"), 424);
  assert.equal(await act("main", "move", { target: writer, after: true }), 409);
  assert.equal(await act("main", "move", { folder: "My bots" }), 409);
  assert.equal(await act("main", "feature"), 200);
  assert.equal((await list()).featured, "main");
  await row(writer).waitFor();
  await tile("main").dragTo(row(helper), { steps: 8 });
  assert.equal(await page.locator(".bot-drag").count(), 0);
  assert.equal((await list()).featured, "main");
  console.log("Main bot refused deletion, moves and clearing");

  await tile("main").click({ button: "right" });
  await item("Replace main bot…").click();
  const dialog = page.getByRole("dialog", { name: "Replace main bot" });
  await dialog.waitFor();
  await page.screenshot({ path: ".lab/replace-main.png" });
  await dialog.getByRole("button", { name: "Writer" }).click();
  await tile(writer).waitFor();
  await page.getByText("Main bot replaced").waitFor();
  await click("Undo");
  await tile("main").waitFor();
  await row(writer).click({ button: "right" });
  await item("Organize").click();
  await item("Make main bot").click();
  await tile(writer).waitFor();
  // The previous main bot is an ordinary bot now.
  await row("main").click({ button: "right" });
  await item("Delete bot").click();
  await click("Delete bot");
  await row("main").waitFor({ state: "detached" });
  assert.equal((await list()).featured, writer);
  console.log("Replace, undo and deleting the previous main bot passed");

  // A paused main bot keeps the role until it returns or someone replaces it.
  assert.equal(await act(writer, "pause"), 200);
  assert.equal((await list()).featured, null);
  await row(helper).waitFor();
  await tile(writer).waitFor({ state: "detached" });
  assert.equal(await page.locator(".chief").count(), 0);
  assert.equal(await act(writer, "restore"), 200);
  assert.equal((await list()).featured, writer);
  assert.equal(await act(writer, "archive"), 200);
  assert.equal(await act(helper, "feature"), 200);
  assert.equal(await act(writer, "restore"), 200);
  assert.equal((await list()).featured, helper);
  console.log("Pause, archive and restore kept the right main bot");

  // With nobody in the role, the first bot in an empty list takes it.
  await act(writer, "trash");
  await act(helper, "archive");
  const old = (await list()).inactive.find((b) => b.id === helper);
  assert.equal(
    (
      await request("/bots?conversation=" + helper, {
        op: "delete",
        name: old.name,
        generation: old.generation,
        revision: old.identity_revision,
      })
    ).status,
    200,
  );
  const first = await create("First");
  assert.equal((await list()).featured, first);
  await tile(first).waitFor();
  await click("Settings");
  await page.getByRole("button", { name: "Shortcuts" }).click();
  const names = await page
    .locator("[role=dialog] .setting-row")
    .allInnerTexts();
  assert(names.some((n) => n.startsWith("First")));
  assert(!names.some((n) => /Chief of Staff|AI Scout/.test(n)));
  await click("Close");
  assert.equal(
    (
      await request("/send?conversation=" + first, {
        id: randomUUID(),
        text: "/save after setup",
      })
    ).status,
    202,
  );
  console.log("Empty list, vacant role and shortcut names passed");
}
