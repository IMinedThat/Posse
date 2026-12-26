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
  const card = page.getByRole("region", { name: "Set up Posse" });
  await card.getByRole("button",{name:/This Mac/}).click();
  await card.getByRole("button",{name:"Use installed Qwen"}).click();
  await card.getByRole("heading", { name: "Meet your first bot" }).waitFor();
  await card.getByText(/ready to chat using the model on this/).waitFor();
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
  const wanted = await card
    .getByLabel("What should it help with first?")
    .inputValue();
  await card.getByRole("button", { name: "Start chatting" }).click();
  await card.waitFor({ state: "detached" });
  await tile("main").getByText("Juniper").waitFor();
  assert.equal((await list()).welcome, false);
  // A new bot speaks first. Its hello is a message that stays, already read
  // and not counted as work.
  const said = (text) =>
    page.locator(".turn .reply").getByText(text, { exact: true });
  await said("Hey! What are we working on?").waitFor();
  await page.locator(".turn .response").waitFor();
  // The first request only waits in the message box.
  const box = page.getByLabel("Message Juniper");
  assert.match(wanted, /^Help me plan my day/);
  assert.equal(await box.inputValue(), wanted);
  await box.fill("");
  await stop();
  await start();
  await page.reload();
  await tile("main").getByText("Juniper").waitFor();
  assert.equal((await list()).bots.length, 1);
  assert.equal(await card.count(), 0);
  console.log("One starter, short setup, rename and restart passed");

  await said("Hey! What are we working on?").waitFor();
  assert.equal(await page.locator(".turn .mine").count(), 0);
  assert.equal(
    await page.getByRole("button", { name: "Share" }).isDisabled(),
    true,
  );
  await click("Settings");
  await page.getByLabel("Your name").fill("Alex");
  await click("Close");
  await click("Create");
  await click("New bot");
  await page.getByPlaceholder("Bot name").fill("Luna");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Create/ })
    .click();
  await said("Hey Alex! What are we working on?").waitFor();
  assert.equal(await page.locator(".turn").count(), 1);
  await page.reload();
  const luna = (await list()).bots.find((b) => b.name === "Luna").id;
  await row(luna).getByText("Hey Alex! What are we working on?").waitFor();
  await row(luna).click();
  await said("Hey Alex! What are we working on?").waitFor();
  const work = async (op) => (await request("/tasks", { op })).json();
  assert.deepEqual((await work("list")).items, []);
  // Its words show a moment before the hello counts as finished.
  for (let i = 0; i < 40 && (await work("counts")).updates; i++)
    await page.waitForTimeout(100);
  assert.equal((await work("counts")).updates, 0);
  // It can still be pinned and found again.
  await page.locator(".turn .response").hover();
  await click("More reply actions");
  await item("Pin reply").click();
  await page.locator(".reply-marks").waitFor();
  assert.equal((await work("list")).items.length, 1);
  // Nothing makes it say hello again.
  assert.equal((await request("/bots", { op: "hello" })).status, 409);
  await tile("main").click();
  await said("Hey! What are we working on?").waitFor();
  assert.equal(await page.locator(".turn").count(), 1);
  assert.equal(await act(luna, "trash"), 200);
  await row(luna).waitFor({ state: "detached" });
  // Writing before the hello is there loses nothing.
  await click("Create");
  await click("New bot");
  await page.getByPlaceholder("Bot name").fill("Hasty");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Create/ })
    .click();
  await page.getByLabel("Message Hasty").fill("What is the capital of Italy?");
  await page.keyboard.press("Enter");
  await said("Rome").waitFor();
  assert.deepEqual(await page.locator(".turn .reply").allInnerTexts(), [
    "Hey Alex! What are we working on?",
    "Rome",
  ]);
  const hasty = (await list()).bots.find((b) => b.name === "Hasty").id;
  assert.equal(await act(hasty, "trash"), 200);
  await row(hasty).waitFor({ state: "detached" });
  console.log("New bots said hello once, by name, and it stayed");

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
