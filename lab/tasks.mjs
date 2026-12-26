import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { database } from "./design-fixture.mjs";
export async function testTasks({
  page,
  click,
  request,
  path,
  start,
  stop,
  origin,
}) {
  const call = async (op, body = {}, status = 200) => {
    const result = await request("/tasks", { op, ...body });
    assert.equal(result.status, status, op);
    return result.json();
  };
  const list = async (body = {}) => (await call("list", body)).items;
  const dialog = page.getByRole("dialog", { name: "Search chats" });
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const open = async () => {
    if (
      !(await page
        .getByRole("button", { name: "Search chats", exact: true })
        .isVisible())
    )
      await click("Find a bot");
    await click("Search chats");
    await dialog.waitFor();
  };
  const send = async (bot, text) => {
    const id = randomUUID();
    assert.equal(
      (await request("/send?conversation=" + bot, { id, text })).status,
      202,
    );
    return id;
  };
  assert.equal(
    (await fetch(origin + "/tasks", { method: "POST", body: '{"op":"list"}' }))
      .status,
    401,
  );
  await call("list", { filter: "__proto__" }, 400);
  await call("list", { before: { id: randomUUID(), stamp: "zero" } }, 400);
  assert.deepEqual(await list(), []);
  const bot = (
    await (
      await request("/bots", {
        op: "create",
        name: "Atlas",
        engine: "codex",
        avatar: 1,
        category: "Travel",
      })
    ).json()
  ).id;
  await page.reload();
  await page.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
  const note = await send(bot, "/save Reykjavík checklist");
  assert.equal((await call("counts")).review, 1);
  await page
    .locator("button.row", { hasText: "Atlas" })
    .getByText("Review needed", { exact: true })
    .waitFor();
  await page.keyboard.press("Control+k");
  await dialog.waitFor();
  await button("Review").click();
  await dialog.locator(".task-open").filter({ hasText: "Reykjavík" }).waitFor();
  await button("Pin Atlas task").click();
  await button("Unpin Atlas task").waitFor();
  await dialog.locator(".task-open").click();
  await page.locator("#turn-" + note + ".task-focus").waitFor();
  assert.equal((await list({ filter: "Review" })).length, 1);
  await click("Allow once");
  await page.getByText("Saved to Library", { exact: true }).first().waitFor();
  assert.equal(
    (await call("seen", { items: [{ id: note, status: "review" }] })).changed,
    0,
  );
  // This chat is open, so its result is read at once. Leaving it, and
  // reloading, must not bring the dot back.
  const settle = async (updated) => {
    for (let i = 0; i < 40; i++) {
      if ((await call("counts")).updated.includes(bot) === updated) return;
      await page.waitForTimeout(100);
    }
    assert.fail("Atlas should " + (updated ? "" : "not ") + "be unread");
  };
  const atlas = page.locator("button.row", { hasText: "Atlas" });
  const dot = page.locator("button.row[data-update]", { hasText: "Atlas" });
  await settle(false);
  await page.locator('[data-placement="main"]').first().click();
  await page.getByLabel("Message Chief of Staff").waitFor();
  await page.waitForTimeout(4500);
  assert.equal(await dot.count(), 0);
  // One that finishes while the chat is closed keeps its dot until opened.
  const finish = async (text) => {
    const id = await send(bot, text);
    assert.equal(
      (await request("/saved?conversation=" + bot, { id, text })).status,
      200,
    );
    return id;
  };
  await finish("/save Harbour walk");
  await dot.waitFor();
  const { through } = await call("counts");
  await finish("/save Ferry times");
  assert.equal((await call("read", { bot, through })).changed, 1);
  await settle(true);
  await call("read", { bot, through: -1 }, 400);
  await call("read", { bot: "nobody", through }, 400);
  await atlas.click();
  await page.getByLabel("Message Atlas").waitFor();
  await settle(false);
  await page.locator('[data-placement="main"]').first().click();
  await page.waitForTimeout(4500);
  assert.equal(await dot.count(), 0);
  await page.reload();
  await page.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await dot.count(), 0);
  // The menu can clear it too, without opening the chat.
  await finish("/save Museum hours");
  await dot.waitFor();
  const bots = async (item) => {
    await atlas.click({ button: "right" });
    await page.getByRole("menuitem", { name: "More" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await bots("Mark as read");
  await dot.waitFor({ state: "detached" });
  await settle(false);
  await bots("Mark as unread");
  await dot.waitFor();
  await bots("Mark as read");
  await dot.waitFor({ state: "detached" });
  console.log("Unread dots cleared by opening a chat and from its menu");
  const newest = await finish("/save Packing checklist");
  assert.equal((await call("counts")).updates, 1);
  await stop();
  await start();
  await page.goto(pathToFileURL(path + "open.html").href);
  await open();
  await button("Pinned").click();
  await page.getByLabel("Search messages").fill("CHECKLIST");
  await dialog.locator(".task-open", { hasText: "Saved" }).waitFor();
  await button("Updates").click();
  await dialog.locator(".task-open", { hasText: "Packing" }).waitFor();
  await button("Mark page read").click();
  await page.waitForFunction(
    () => document.querySelector(".task-choices button")?.disabled,
  );
  assert.equal((await call("counts")).updates, 0);
  await click("Close");
  const stopId = await send(
    "scout",
    "Write a long story about a cabin in the mountains.",
  );
  await open();
  await button("Working").click();
  await button("Stop task for AI Scout").click();
  await dialog.getByText("No matching messages.").waitFor();
  assert.equal((await list({ bot: "scout" }))[0].status, "cancelled");
  await call("stop", { id: stopId, status: "running" }, 409);
  await click("Close");
  console.log(
    "Review routing, scoped pins, unread status, restart and selective stop passed",
  );
  const room = (
    await (
      await request("/rooms", {
        op: "create",
        name: "Planning",
        members: [
          { id: "main", role: "Planner" },
          { id: bot, role: "Guide" },
        ],
      })
    ).json()
  ).id;
  assert.equal(
    (
      await request("/rooms", {
        op: "ask",
        after: null,
        id: randomUUID(),
        room,
        target: "main",
        text: "What is the capital of Italy? One word.",
      })
    ).status,
    202,
  );
  await open();
  await page.getByLabel("Task source").selectOption("Group");
  await page.getByLabel("Search messages").fill("rome");
  await dialog
    .locator(".task-open", { hasText: "Completed" })
    .waitFor({ timeout: 60000 });
  const [entry] = await list({ source: "Group", query: "Rome" });
  assert.equal(entry.room, room);
  assert.ok(!entry.prompt.includes("Group discussion."));
  await dialog.locator(".task-open").click();
  await page.locator(".discussion #turn-" + entry.id + ".task-focus").waitFor();
  await open();
  await button("Pinned").click();
  await dialog.locator(".task-open", { hasText: "Reykjavík" }).click();
  await page.locator("#turn-" + note + ".task-focus").waitFor();
  assert.equal(
    (await request("/clear?conversation=" + bot, { id: newest })).status,
    200,
  );
  assert.equal((await list({ filter: "Pinned" })).length, 0);
  const db = await database(path);
  try {
    await db.query(
      "INSERT INTO runs(id,conversation,prompt,status) SELECT gen_random_uuid(),'main','Page '||i,'error' FROM generate_series(1,36) i",
    );
    const first = await call("list", { filter: "Issues" });
    assert.equal(first.more, true);
    const { id, stamp } = first.items.at(-1);
    const next = await list({ filter: "Issues", before: { id, stamp } });
    assert.equal(next.length, 6);
    assert.equal(new Set([...first.items, ...next].map((t) => t.id)).size, 36);
    await page.setViewportSize({ width: 390, height: 844 });
    await click("Bots");
    await open();
    await button("Issues").click();
    await button("Older").click();
    await button("Newer").waitFor();
    await page.waitForFunction(
      () => document.querySelectorAll(".task-row").length === 6,
    );
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    console.log(
      "Group reply search, exact links, scoped clearing, issue pagination and mobile checks passed",
    );
    // Tie every timestamp so the page boundary also depends on the run ID.
    await db.query(`
      INSERT INTO runs(id,conversation,prompt,status,pinned,changed,model)
      SELECT gen_random_uuid(),CASE WHEN i=0 THEN 'scout' ELSE 'main' END,
        'Bookmark '||i,'done',true,now(),'demo' FROM generate_series(0,201) i`);
    const pins = { bot: "main", filter: "Pinned" };
    const batch = { ...pins, pinBatch: true };
    const pinPage = await call("list", batch);
    assert.equal(pinPage.items.length, 200);
    assert.equal(pinPage.more, true);
    const last = pinPage.items.at(-1);
    const tail = await call("list", {
      ...batch,
      before: { id: last.id, stamp: last.stamp },
    });
    assert.equal(tail.more, false);
    assert.equal(tail.items.length, 1);
    const items = [...pinPage.items, ...tail.items];
    assert.ok(items.every((t) => t.pinned && t.conversation === "main"));
    const ids = items.map((t) => t.id);
    assert.deepEqual(ids, [...new Set(ids)].sort().reverse());
    assert.deepEqual(await list(pins), items.slice(0, 30));
    for (const extra of [
      { bot: "" },
      { filter: "All" },
      { source: "Chat" },
      { query: "Bookmark" },
    ])
      assert.equal((await list({ ...batch, ...extra })).length, 30);
  } finally {
    await db.end();
  }
}
