import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { Client } from "pg";
export async function testRooms({ page, click, request, path, start, stop }) {
  const call = (op, body = {}) => request("/rooms", { op, ...body });
  const list = async () => (await call("list")).json();
  const [a, b] = ["main", "scout"].map((id) => ({ id, role: "" }));
  assert.equal(
    (await call("create", { name: "Duplicate", members: [a, a] })).status,
    400,
  );
  const drafts = [];
  for (const name of ["Writer", "Editor"]) {
    const res = await request("/bots", {
      op: "create",
      name,
      category: "Team",
      avatar: 1,
      engine: "codex",
    });
    assert.equal(res.status, 201);
    drafts.push({ id: (await res.json()).id, role: name });
  }
  const four = await call("create", {
    name: "Four bots",
    members: [a, b, ...drafts],
  });
  assert.equal(four.status, 201);
  const extra = (await four.json()).id;
  assert.equal(
    (await call("create", { name: "FOUR BOTS", members: [a, b] })).status,
    409,
  );
  assert.equal(
    (await call("delete", { room: extra, after: null })).status,
    200,
  );
  const prefsBefore = await (
    await request("/preferences", { op: "list" })
  ).json();
  assert.equal(
    (
      await request("/preferences", {
        op: "memory",
        value: "private note in memory",
        revision: prefsBefore.identity_revision,
      })
    ).status,
    200,
  );
  await click("Create");
  await click("New group chat");
  await page.getByLabel("Group name").fill("Weekend plans");
  for (const name of ["Chief of Staff", "AI Scout"])
    await page
      .getByRole("dialog")
      .getByRole("button", { name: new RegExp(name) })
      .click();
  await page.getByLabel("Role for AI Scout").fill("Geographer");
  await click("Create group");
  const input = page.getByLabel("Message Weekend plans");
  await input.waitFor();
  const room = (await list())[0].id;
  const read = async () => (await call("read", { room })).json();
  const ask = (text, after = null, extra = {}) =>
    call("ask", { room, text, id: randomUUID(), after, ...extra });
  await page.getByLabel("Ask", { exact: true }).selectOption("auto");
  await input.fill("Geographer question");
  await page.getByText(/Reply from AI Scout/).waitFor();
  assert.equal(
    (
      await ask("Geographer question", null, {
        auto: true,
        lead: "main",
        target: "main",
      })
    ).status,
    409,
  );
  await page.getByLabel("Ask", { exact: true }).selectOption("");
  assert.equal((await ask("/file blocked")).status, 400);
  assert.equal((await ask("test", null, { target: "missing" })).status, 400);
  const note = randomUUID();
  assert.equal(
    (
      await request("/send?conversation=scout", {
        text: "/save private note",
        id: note,
      })
    ).status,
    202,
  );
  assert.equal((await ask("Busy test")).status, 409);
  assert.deepEqual(await read(), []);
  assert.equal(
    (await request("/denied?conversation=scout", { id: note })).status,
    200,
  );
  await input.fill("What is the capital of France? Give only the city name.");
  await click("Send");
  await page.getByRole("button", { name: "Stop AI Scout" }).waitFor();
  assert.equal((await ask("stale")).status, 409);
  const waitDone = async (n) =>
    page.waitForFunction(
      (count) =>
        document.querySelectorAll('.answer[data-status="done"]').length >=
        count,
      n,
      { timeout: 75000 },
    );
  await waitDone(2);
  const [first] = await read();
  assert.equal(first.answers.length, 2);
  for (const answer of first.answers) assert.match(answer.reply, /Paris/i);
  console.log(
    "Atomic group dispatch, busy rollback and concurrent local replies passed",
  );
  await click("Summarize replies");
  await waitDone(3);
  const second = (await read()).at(-1);
  assert.equal(second.summary, true);
  assert.equal(second.answers.length, 1);
  assert.equal((await ask("stale again", first.id)).status, 409);
  await page.getByLabel("Ask", { exact: true }).selectOption("scout");
  await input.fill("Tell me more about it.");
  await page.locator("button.chief").click();
  await page.getByLabel("Message Chief of Staff").waitFor();
  await page.locator(".room-row", { hasText: "Weekend plans" }).click();
  assert.equal(await input.inputValue(), "Tell me more about it.");
  assert.equal(
    await page.getByLabel("Ask", { exact: true }).inputValue(),
    "scout",
  );
  await click("Send");
  await click("Stop AI Scout");
  await page
    .locator("article")
    .getByText("Stopped", { exact: true })
    .waitFor();
  const latest = (await read()).at(-1);
  assert.equal(latest.answers.length, 1);
  assert.equal(latest.answers[0].status, "cancelled");
  await stop();
  await start();
  await page.goto(pathToFileURL(path + "open.html").href);
  await page.locator(".room-row", { hasText: "Weekend plans" }).click();
  await waitDone(3);
  assert.equal((await read()).length, 3);
  const db = new Client({
    user: "postgres",
    host: "127.0.0.1",
    port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
    password: readFileSync(path + "password", "utf8"),
  });
  await db.connect();
  try {
    const rows = (
      await db.query(
        "SELECT prompt,restricted FROM runs WHERE round_id IS NOT NULL",
      )
    ).rows;
    assert.equal(rows.length, 4);
    assert.ok(
      rows.every((r) => r.restricted && !r.prompt.includes("private note")),
    );
    assert.ok(rows.some((r) => r.prompt.includes("Geographer")));
    assert.ok(rows.some((r) => r.prompt.includes("Paris")));
    const history = await page.evaluate(async () =>
      Promise.all(
        ["main", "scout"].map(
          async (bot) =>
            (
              await (
                await fetch("/export?conversation=" + bot, {
                  headers: {
                    authorization: "Bearer " + sessionStorage.workspace,
                  },
                })
              ).json()
            ).events,
        ),
      ),
    );
    assert.equal(history[0].length, 0);
    assert.ok(!JSON.stringify(history).includes("Paris"));
    const mainNote = randomUUID();
    assert.equal(
      (await request("/send", { text: "/save personal item", id: mainNote }))
        .status,
      202,
    );
    assert.equal((await request("/saved", { id: mainNote })).status, 200);
    assert.equal((await request("/clear", { id: mainNote })).status, 200);
    assert.equal((await read()).length, 3);
    const usage = await (await request("/preferences", { op: "list" })).json();
    assert.ok(usage.usage.some((u) => Number(u.measured) > 0));
    const prefs = async (op) =>
      request("/preferences?conversation=scout", {
        op,
        passphrase: randomUUID(),
        value: "sk-" + randomUUID(),
      });
    assert.equal((await prefs("store")).status, 200);
    assert.equal(
      (
        await request("/connection?conversation=scout", {
          connection: "api-key",
          remote: "offline",
        })
      ).status,
      200,
    );
    assert.equal((await ask("cloud denied", latest.id)).status, 403);
    assert.equal((await read()).length, 3);
    const roster = await (await request("/bots", { op: "list" })).json();
    const scout = roster.bots.find((b) => b.id === "scout");
    const retire = (body) =>
      request("/bots?conversation=scout", {
        name: scout.name,
        generation: scout.generation,
        revision: scout.identity_revision,
        layout: roster.revision,
        ...body,
      });
    assert.equal((await retire({ op: "trash" })).status, 200);
    assert.equal((await retire({ op: "delete" })).status, 423);
    const before = await read();
    assert.equal((await retire({ op: "delete", detach: true })).status, 200);
    const after = await read();
    assert.deepEqual(
      after,
      before.map((r) => ({
        ...r,
        answers: r.answers.map((a) =>
          a.conversation === "scout" ? { ...a, conversation: null } : a,
        ),
      })),
    );
    assert.deepEqual(
      (await list())[0].members.map((m) => m.id),
      ["main"],
    );
    assert.equal(
      (await ask("stale target", latest.id, { target: "scout" })).status,
      400,
    );
    console.log(
      "Explicit purge detached Scout and retained group answers with their original attribution",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await click("Bots");
    await page.locator(".room-row", { hasText: "Weekend plans" }).click();
    await input.waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await click("Show details");
    await click("Delete group chat");
    await click("Delete permanently");
    await page.getByLabel("Message Chief of Staff").waitFor();
    assert.deepEqual(await list(), []);
    assert.equal(
      (await db.query("SELECT * FROM runs WHERE round_id IS NOT NULL"))
        .rowCount,
      0,
    );
    assert.equal(
      (await db.query("SELECT * FROM runs WHERE id=$1", [note])).rowCount,
      0,
    );
    console.log(
      "Summary, selective stop, restart, private history, cloud refusal, mobile layout and scoped deletion passed",
    );
  } finally {
    await db.end();
  }
}
