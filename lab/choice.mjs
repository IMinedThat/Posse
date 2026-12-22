import { Client } from "pg";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export async function testChoice({
  page,
  click,
  request,
  path,
  origin,
  stop,
  start,
}) {
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  assert.equal(icon, "/assets/posse.png");
  const response = await fetch(origin + icon);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.deepEqual(
    Buffer.from(await response.arrayBuffer()),
    readFileSync("public/assets/posse.png"),
  );
  const key = (k) => page.keyboard.press(k);
  const input = page.locator(".composer textarea");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const settings = async () => {
    await key("Control+,");
    await button("Change avatar").waitFor();
  };
  let a, b, history, question;
  const alert = page.locator(".task-alerts button");
  const db = new Client({
    user: "postgres",
    host: "127.0.0.1",
    port: 55443,
    password: readFileSync(path + "password", "utf8"),
  });
  await db.connect();
  try {
    const identity = async (id) =>
      (
        await db.query(
          "SELECT name,avatar,instructions,identity_revision FROM bots WHERE id=$1",
          [id],
        )
      ).rows[0];
    const before = await identity("chief");
    await settings();
    await page.locator('[data-page="Model"]').click();
    await page.route("**/models?*", (route) => route.abort(), { times: 1 });
    await click("Refresh models");
    await page.getByText(/Couldn’t refresh models/).waitFor();
    assert.ok(await page.getByLabel("Model for Chief of Staff").isEnabled());
    await click("Refresh models");
    await page.getByText("2 installed", { exact: true }).waitFor();
    // People pick a model. The engine behind it is never a question.
    assert.equal(await page.getByLabel(/^Engine/).count(), 0);
    await key("Escape");
    await key("Escape");
    await key("Control+/");
    assert.ok(await input.evaluate((el) => document.activeElement === el));
    const other = await page.context().browser().newPage();
    await other.goto(pathToFileURL(path + "open.html").href);
    await other.getByRole("button", { name: "Bot settings" }).click();
    await other.getByLabel("Name", { exact: true }).fill("Unsaved");
    const edit = async (name, instructions, avatar) => {
      await settings();
      await key("Tab");
      assert.ok(
        await button("Change avatar").evaluate(
          (el) => document.activeElement === el,
        ),
      );
      await key("Enter");
      await page.getByLabel("Name", { exact: true }).fill(name);
      await click(avatar + " avatar");
      await page.getByLabel("Instructions", { exact: true }).fill(instructions);
      await click("Save changes");
      await page.getByPlaceholder("Message " + name).waitFor();
      await page.getByText(/^Saved/).waitFor();
      await click("Close");
    };
    await edit("Writer", "Draft concise, clear prose.", "cloud");
    const writer = await identity("chief");
    assert.equal(writer.avatar, 2);
    assert.equal(writer.instructions, "Draft concise, clear prose.");
    await other.getByText(/changed in another window/).waitFor();
    assert.ok(
      await other.getByRole("button", { name: "Save changes" }).isDisabled(),
    );
    await other.close();
    const patch = {
      identity: { name: "Stale", avatar: 0, instructions: "" },
      identityRevision: before.identity_revision,
    };
    assert.equal((await request("/identity", patch)).status, 409);
    assert.equal(
      (
        await request("/send", {
          id: randomUUID(),
          text: "stale",
          identityRevision: before.identity_revision,
        })
      ).status,
      409,
    );
    patch.identityRevision = writer.identity_revision;
    patch.identity.name = "ai scout";
    assert.equal((await request("/identity", patch)).status, 422);
    patch.identity.name = " ";
    assert.equal((await request("/identity", patch)).status, 400);
    patch.identity.name = "Unwanted";
    await key("Control+2");
    await edit(
      "Researcher",
      "Analyze the supplied notes. Distinguish evidence from guesses.",
      "octopus",
    );
    console.log(
      "Keyboard editing, discovery, disabled engines, duplicate names and stale revisions passed",
    );
    question =
      "Notes: 12 of 20 readers preferred print. What percentage preferred print? Give a brief explanation.";
    const draft =
      "Write a long story about a library opening in the mountains. Include twenty numbered chapters.";
    await key("Control+1");
    await input.fill(draft);
    await key("Enter");
    await button("Stop").waitFor();
    await key("Control+2");
    await input.fill(question);
    await key("Enter");
    await button("Stop").waitFor();
    let overlap = false;
    for (let i = 0; i < 200; i++) {
      if (
        (await db.query("SELECT id FROM runs WHERE status='running'"))
          .rowCount === 2
      ) {
        overlap = true;
        break;
      }
      await delay(25);
    }
    assert.ok(overlap, "Both workers must have claimed their jobs");
    assert.equal((await request("/identity", patch)).status, 409);
    await key("Control+1");
    await page.locator(".turn .reply").first().waitFor();
    await click("Stop");
    await page
      .locator("article")
      .getByText("Cancelled", { exact: true })
      .waitFor();
    await alert.filter({ hasText: "Reply ready" }).waitFor({ timeout: 45000 });
    assert.equal(await page.title(), "(1) Posse");
    await alert.focus();
    await key("Enter");
    await page.getByPlaceholder("Message Researcher").waitFor();
    assert.ok((await page.locator(".turn .reply").innerText()).length > 0);
    await alert.waitFor({ state: "hidden" });
    history = async (conversation) =>
      await (
        await fetch(origin + "/export?conversation=" + conversation, {
          headers: {
            authorization: "Bearer " + readFileSync(path + "owner", "utf8"),
          },
        })
      ).json();
    a = await history("main");
    b = await history("scout");
    assert.equal(a.bot, "Writer");
    assert.equal(a.events.at(-1).kind, "cancelled");
    assert.equal(a.events.at(-1).identity_revision, writer.identity_revision);
    assert.equal(b.events.at(-1).kind, "done");
    assert.equal(b.events.at(-1).engine, "hermes");
  } finally {
    await db.end();
  }
  await stop();
  await start();
  await page.reload();
  await page.getByPlaceholder("Message Writer").waitFor();
  await page
    .locator("article")
    .getByText("Cancelled", { exact: true })
    .waitFor();
  assert.deepEqual(await history("main"), a);
  assert.deepEqual(await history("scout"), b);
  assert.equal(await alert.count(), 0);
  await key("Control+2");
  await page.getByText(question, { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await settings();
  await click("Change avatar");
  assert.ok(
    await page
      .getByRole("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  assert.equal(
    await button("octopus avatar").getAttribute("aria-pressed"),
    "true",
  );
  await key("Escape");
  assert.equal(
    (
      await request("/send", {
        id: randomUUID(),
        text: "/save Revisit opening paragraph",
      })
    ).status,
    202,
  );
  await alert.filter({ hasText: "Review needed" }).click();
  await click("Deny");
  await page.getByText("Note discarded", { exact: true }).waitFor();
  console.log(
    "Overlapping runs, selective cancellation, notifications, restart and exact histories passed",
  );
}
