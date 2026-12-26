import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
export async function rosterTest({ page, request, click, stop, start, path }) {
  const list = async () =>
    await (await request("/bots", { op: "list" })).json();
  const row = (id) => page.locator('[data-placement="' + id + '"]');
  const menu = async (id, label) => {
    await row(id).click({ button: "right" });
    const item = (name) => page.getByRole("menuitem", { name, exact: true });
    await item("Edit bot").waitFor();
    assert.equal(await page.getByRole("menuitem").count(), 6);
    if (/^Mark|Snooze|notifications|^Archive$/.test(label))
      await item("More").click();
    if (/main bot$|^(Pin|Unpin) bot/.test(label))
      await item("Organize").click();
    await item(label).click();
  };
  await row("scout").click({ button: "right" });
  const popup = page.getByRole("menu");
  await popup.waitFor();
  assert.ok((await popup.boundingBox()).height < 235);
  await popup.screenshot({ path: ".lab/test-bot-menu.png" });
  await page.getByRole("menuitem", { name: "Organize" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Back" }).press("ArrowLeft");
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  await row("scout").hover();
  await page.mouse.down();
  const target = await row("main").boundingBox();
  await page.mouse.move(target.x + 10, target.y + 10, { steps: 10 });
  await page.locator(".bot-drag .face").waitFor();
  assert.equal(await page.locator(".bot-drag").textContent(), "AI Scout");
  await page.locator(".bot-drag").screenshot({ path: ".lab/test-drag.png" });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await page.locator(".bot-drag").count(), 0);
  assert.equal((await list()).featured, "main");
  await menu("scout", "Mark as unread");
  await menu("scout", "Pin bot");
  await page.reload();
  await page
    .locator(
      '.roster-section:has-text("Pinned") [data-placement="scout"][data-update]',
    )
    .waitFor();
  await menu("scout", "Mark as read");
  await menu("scout", "Unpin bot");
  await menu("scout", "Snooze until…");
  await page.locator("input[name=until]").fill("2035-01-02T09:30");
  await click("Snooze");
  await menu("scout", "Unmute notifications");
  await click("Create");
  await click("New folder");
  await page.getByLabel("Folder name").fill("Later");
  await click("Create folder");
  await page.getByText("Drop a bot here").waitFor();
  await page.reload();
  await click("Manage Later");
  await click("Move group up");
  await page.waitForFunction(() =>
    document.querySelector(".section-title")?.textContent.includes("Later"),
  );
  await row("scout").dragTo(page.getByText("Drop a bot here"));
  await page
    .locator('.roster-section:has-text("Later") [data-placement="scout"]')
    .waitFor();
  await click("Undo");
  await page.getByText("Drop a bot here").waitFor();
  await row("scout").dragTo(page.getByText("Drop a bot here"));
  await page
    .locator('.roster-section:has-text("Later") [data-placement="scout"]')
    .waitFor();
  await click("Manage Later");
  await click("Remove folder");
  await page
    .getByRole("button", { name: "Manage Later" })
    .waitFor({ state: "detached" });
  assert.equal(
    (await list()).bots.find((b) => b.id === "scout").category,
    "My bots",
  );
  await page.getByText("Drop a bot here").waitFor({ state: "detached" });
  const initial = await list();
  const category = initial.bots.find((b) => b.id === "scout").category;
  const ids = initial.bots
    .filter((b) => b.category === category)
    .map((b) => b.id);
  const batch = { op: "pauseGroup", ids, category, revision: initial.revision };
  assert.equal(
    (await request("/bots", { ...batch, ids: [...ids, "missing"] })).status,
    409,
  );
  await click("Manage " + category);
  await page.getByLabel("Group name", { exact: true }).fill("Planning");
  await click("Rename group");
  await page.getByRole("button", { name: "Manage Planning" }).waitFor();
  assert.equal((await request("/bots", batch)).status, 409);
  const latest = await list();
  assert.equal(
    (
      await request("/bots", {
        ...batch,
        category: "Planning",
        revision: latest.revision,
      })
    ).status,
    200,
  );
  for (const id of ids) {
    const roster = await list(),
      b = roster.inactive.find((b) => b.id === id);
    assert.equal(b.lifecycle, "paused");
    assert.equal(
      (
        await request("/bots?conversation=" + id, {
          op: "restore",
          layout: roster.revision,
          revision: b.identity_revision,
          generation: b.generation,
        })
      ).status,
      200,
    );
  }
  if (ids.includes("main"))
    await request("/bots", {
      op: "feature",
      revision: (await list()).revision,
    });
  await page.reload();
  await menu("main", "Snooze for an hour");
  await menu("main", "Unmute notifications");
  await menu("main", "Edit bot");
  await click("Screen avatar");
  await click("Lagoon");
  await click("Save changes");
  await page.getByText(/^Saved/).waitFor();
  await click("Close");
  await page.locator(".chief [data-symbol] [data-glass]").waitFor();
  assert.equal((await list()).bots[0].color, "#27c5be");
  const history = await (
    await request("/preferences", { op: "profileHistory" })
  ).json();
  assert.equal(history[0].name, "Chief of Staff");
  const screen = (await list()).bots[0].avatar;
  assert.ok([11, 14].includes(screen));
  assert.notEqual(history[0].avatar, screen);
  const composer = page.getByLabel("Message Chief of Staff");
  await composer.fill("Change your role to Coordinator");
  await click("Send");
  assert.equal(
    await page.getByLabel("Role (optional)").inputValue(),
    "Coordinator",
  );
  await click("More settings");
  await click("Template & history");
  await click("Previous versions");
  await page
    .getByText(/^Chief of Staff ·/)
    .first()
    .click();
  await click("Preview this version");
  await click("Discard");
  await page.keyboard.press("Escape");
  assert.equal((await list()).bots[0].avatar, screen);
  await click("Add");
  assert.deepEqual(
    await page.locator(".add-sheet button:not([aria-label])").evaluateAll(nodes => nodes.map(n => n.innerText.split(/⌘|Ctrl/)[0].trim())),
    ["Attach files", "Point and chat", "Teach a task"],
  );
  const add = page.locator(".add-sheet [role=dialog]");
  await add.screenshot({ path: ".lab/test-add.png" });
  assert.ok((await add.boundingBox()).width <= 242);
  assert.equal(await add.locator(".record-task circle").count(), 2);
  await click("Teach a task");
  await page
    .getByRole("button", { name: /^(Describe the steps|Write the steps instead)$/ })
    .click();
  await page.getByLabel("Task name").fill("Export list");
  await click("Edit as text");
  await page
    .getByLabel("Steps", { exact: true })
    .fill("Open the list and review it.");
  await click("Save task");
  await click("Done");
  assert.match(path, /^\.lab\/test-[a-f0-9-]{36}\/$/);
  const directory = path + "Samples";
  mkdirSync(directory);
  for (const name of [
    "report.txt",
    "private-key.txt",
    "credentials.json",
    ".hidden.txt",
  ])
    writeFileSync(directory + "/" + name, "synthetic");
  await page.getByText("Local folder", { exact: true }).click();
  await page.locator("input[webkitdirectory]").setInputFiles(directory);
  await page
    .getByRole("button", { name: "Attach Samples/report.txt" })
    .waitFor();
  assert.equal(
    await page.getByRole("button", { name: /^Attach Samples/ }).count(),
    1,
  );
  await click("Revoke Samples");
  assert.equal(
    await page.getByRole("button", { name: /^Attach Samples/ }).count(),
    0,
  );
  console.log(
    "Library folder selection, filtered sensitive filenames and revoke passed",
  );
  await page.locator(".skill > summary").click();
  await click("Use in chat");
  const editor = page.getByLabel("Message Chief of Staff");
  assert.match(await editor.inputValue(), /Open the list/);
  await editor.fill("/open the list");
  await page.getByRole("option", { name: /Task Export list/ }).click();
  assert.equal(await editor.inputValue(), "Use my task Export list");
  await click("Send");
  await page.waitForFunction(() =>
    document
      .querySelector(".composer textarea")
      .value.includes("Open the list"),
  );
  const skill = async (bot, body) =>
    request("/skills?conversation=" + bot, body);
  const versions = async (bot) =>
    (await (await skill(bot, { op: "list" })).json()).skills;
  const [first] = await versions("main");
  assert.equal(first.version, 1);
  assert.deepEqual(await versions("scout"), []);
  const recipient = (await list()).bots.find((b) => b.id === "scout");
  const copy = {
    ...first,
    op: "copy",
    approved: true,
    target: recipient.id,
    generation: recipient.generation,
    revision: recipient.identity_revision,
  };
  assert.equal((await skill("main", { ...copy, revision: -1 })).status, 409);
  assert.equal(
    (await skill("main", { ...copy, steps: "Altered" })).status,
    409,
  );
  assert.equal((await skill("main", { ...copy, approved: false })).status, 400);
  const correction = { ...first, op: "save", steps: "Review the list twice." };
  assert.equal((await skill("main", correction)).status, 201);
  assert.equal((await skill("main", correction)).status, 409);
  assert.equal((await skill("scout", correction)).status, 409);
  assert.equal(
    (await skill("main", { ...first, op: "save", version: 2 })).status,
    201,
  );
  assert.deepEqual(
    (await versions("main")).map((v) => v.version),
    [3, 2, 1],
  );
  assert.equal(
    (
      await skill("main", {
        ...first,
        op: "save",
        version: 3,
        steps: "Export {{date}} and label {{date}}.",
      })
    ).status,
    201,
  );
  await editor.fill("Use my task Export list");
  await click("Send");
  await page.getByLabel("Date", { exact: true }).fill("Friday");
  await click("Preview in chat");
  await page
    .getByRole("dialog", { name: "Task inputs" })
    .waitFor({ state: "detached" });
  assert.match(await editor.inputValue(), /v4\nExport Friday and label Friday/);
  assert.ok(!(await versions("main"))[0].steps.includes("Friday"));
  assert.equal(
    (
      await skill("main", {
        ...first,
        op: "save",
        version: 4,
        steps: "Requires: Linear\nCheck the report.",
      })
    ).status,
    201,
  );
  await editor.fill("Use my task Export list");
  await click("Send");
  await page.getByText(/Linear · Choose one verified connection/).waitFor();
  assert.ok(
    await page.getByRole("button", { name: "Preview in chat" }).isDisabled(),
  );
  await page.keyboard.press("Escape");
  assert.equal(
    (
      await skill("main", {
        ...first,
        op: "save",
        version: 5,
        steps: "password=test-only",
      })
    ).status,
    400,
  );
  assert.equal(
    (await skill("main", { ...first, op: "save", version: 5 })).status,
    201,
  );
  assert.equal((await versions("main"))[0].steps, first.steps);
  console.log(
    "Task access check, credential refusal and previous version restore passed",
  );
  assert.equal((await skill("main", copy)).status, 409);
  assert.equal((await skill("main", { ...copy, version: 6 })).status, 201);
  assert.equal((await skill("main", { ...copy, version: 6 })).status, 409);
  const [copied] = await versions("scout");
  assert.equal(copied.origin, "Shared copy");
  assert.equal(copied.source_version, 6);
  assert.equal(copied.version, 1);
  assert.notEqual(copied.id, first.id);
  assert.equal((await skill("scout", { ...copied, op: "remove" })).status, 200);
  assert.equal((await versions("main")).length, 6);
  console.log(
    "Reviewed copy, stale target refusal and independent task removal passed",
  );
  await editor.fill("Hey set up a routine");
  await click("Send");
  await page.getByText("What should I do?", { exact: true }).waitFor();
  await editor.fill("Every weekday at 8 am, summarize yesterday");
  await click("Send");
  await click("Confirm schedule");
  await page.locator(".schedule-line").waitFor();
  assert.deepEqual(
    (await (await request("/routines", { op: "list" })).json()).routines[0]
      .days,
    [1, 2, 3, 4, 5],
  );
  await editor.fill("@summarize");
  await page.getByRole("option", { name: /Routine.*summarize/i }).click();
  assert.match(await editor.inputValue(), /^Test routine /);
  await editor.fill("Move that to nine except Fridays");
  await click("Send");
  await click("Confirm move");
  await page.locator(".action-card").waitFor({ state: "detached" });
  const changed = (await (await request("/routines", { op: "list" })).json())
    .routines;
  assert.equal(changed.length, 1);
  assert.deepEqual(changed[0].days, [1, 2, 3, 4]);
  assert.ok(changed[0].wall.endsWith("T09:00"));
  await editor.fill("Skip that routine");
  await click("Send");
  await click("Confirm skip");
  await page.locator(".action-card").waitFor({ state: "detached" });
  await click("Undo schedule change");
  await page.getByText("Schedule change undone", { exact: true }).waitFor();
  const restored = (await (await request("/routines", { op: "list" })).json())
    .routines[0];
  assert.equal(restored.wall, changed[0].wall);
  assert.notEqual(restored.revision, changed[0].revision);
  await editor.fill("Keep me with Chief");
  await row("scout").dragTo(row("main"), {
    targetPosition: { x: 10, y: 10 },
    steps: 12,
  });
  await page.locator('.chief[data-placement="scout"]').waitFor();
  assert.equal(await editor.inputValue(), "Keep me with Chief");
  await click("Undo");
  await page.locator('.chief[data-placement="main"]').waitFor();
  await menu("scout", "Make main bot");
  await page.locator('.chief[data-placement="scout"]').waitFor();
  await editor.fill("Watch me export a report, then do it every Friday.");
  await click("Send");
  await page
    .getByRole("button", { name: /^(Describe the steps|Write the steps instead)$/ })
    .click();
  assert.equal(
    await page.getByLabel("Task name").inputValue(),
    "export a report",
  );
  await click("Edit as text");
  await page
    .getByLabel("Steps", { exact: true })
    .fill("Review the sample report.");
  await click("Save task");
  await page.getByText("When should I do that?").waitFor();
  await editor.fill("at 9 am");
  await click("Send");
  await page.getByText(/won’t replay clicks/).waitFor();
  await click("Cancel");
  await page.getByText(/won’t replay clicks/).waitFor({ state: "detached" });
  console.log(
    "Color, task teaching, conversational schedule, drag and draft ownership passed",
  );
  const note = crypto.randomUUID();
  assert.equal(
    (
      await request("/send?conversation=main", {
        text: "/save discard on deletion",
        id: note,
      })
    ).status,
    202,
  );
  await page
    .getByText("discard on deletion", { exact: false })
    .first()
    .waitFor();
  for (const id of ["main", "scout"]) {
    if (id === "main") {
      await menu(id, "Delete bot");
      await page.getByText("What’s connected").click();
      await page.getByText("Active routines · 1").waitFor();
      await click("Stop and delete");
    }
    // Scout is the main bot now. It can be archived but not deleted.
    else await menu(id, "Archive");
    await row(id).waitFor({ state: "detached" });
    assert.equal(
      (await request("/send?conversation=" + id, { text: "must not run" }))
        .status,
      404,
    );
  }
  await page.getByText("Create a bot", { exact: true }).waitFor();
  await stop();
  // First-run setup must leave the bots of an existing workspace alone.
  await start(true);
  await page.reload();
  await page.getByText("Create a bot", { exact: true }).waitFor();
  const empty = await list();
  assert.equal(empty.bots.length, 0);
  assert.equal(empty.inactive.length, 2);
  assert.equal(empty.welcome, false);
  const result = await request("/bots", {
    op: "create",
    name: "New",
    avatar: 11,
    category: "People",
    engine: "codex",
    color: "#123456",
  });
  assert.equal(result.status, 201);
  const created = await result.json();
  assert.equal(created.bots[0].private_display, created.id);
  await page.reload();
  await row(created.id).waitFor();
  await click("Create");
  await click("Paused and deleted bots");
  await page
    .locator(".inactive-row")
    .filter({ hasText: "Chief of Staff" })
    .getByRole("button", { name: "Put back Chief of Staff" })
    .click();
  await row("main").waitFor();
  assert.equal(
    (await (await request("/routines", { op: "list" })).json()).routines[0]
      .enabled,
    false,
  );
  await click("Create");
  await click("Paused and deleted bots");
  await page.getByRole("button", { name: /^Erase .+ forever$/ }).click();
  await click("Erase forever");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.deepEqual((await list()).inactive, []);
  const chief = (await list()).bots.find((b) => b.id === "main");
  await menu("main", "Delete bot");
  await click("Delete bot");
  await row("main").waitFor({ state: "detached" });
  assert.equal(
    (
      await request("/bots?conversation=main", {
        op: "delete",
        revision: chief.identity_revision,
        generation: chief.generation,
        name: chief.name,
      })
    ).status,
    200,
  );
  await stop();
  await start();
  const finalRoster = await list();
  assert.equal(finalRoster.bots[0].id, created.id);
  const pause = {
    op: "pauseAll",
    category: "",
    revision: finalRoster.revision,
    ids: finalRoster.bots.map((b) => b.id),
  };
  assert.equal((await request("/bots", { ...pause, ids: [] })).status, 409);
  assert.equal((await request("/bots", pause)).status, 200);
  assert.equal((await request("/bots", pause)).status, 409);
  assert.equal((await list()).bots.length, 0);
  assert.equal((await list()).inactive[0].lifecycle, "paused");
  console.log("Task picker and workspace pause without either starter passed");
  console.log(
    "Starter deletion, archived main bot, restart with no bots, fresh identity and safe restore passed",
  );
}
