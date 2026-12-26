import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import {
  rmdirSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import pg from "pg";

export async function lifecycleTest({ page, request, path, start, crash }) {
  assert.match(path, /^\.lab\/test-[a-f0-9-]{36}\/$/);
  const connect = async () => {
    const db = new pg.Client({
      host: "127.0.0.1",
      port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
      database: "postgres",
      user: "postgres",
      password: readFileSync(path + "password", "utf8"),
    });
    await db.connect();
    return db;
  };
  const call = (bot, data) => request("/bots?conversation=" + bot, data);
  const list = async () => await (await call("main", { op: "list" })).json();
  await page.locator(".composer").waitFor();
  if (process.platform === "darwin" && existsSync(".lab/extract")) {
    await page.locator(".composer").evaluate(async (form) => {
      const data = new DataTransfer();
      for (const name of ["April", "June"]) {
        const canvas = document.createElement("canvas");
        canvas.width = 680;
        canvas.height = 120;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 680, 120);
        ctx.fillStyle = "black";
        ctx.font = "bold 48px Arial";
        ctx.fillText(name + " sample report", 25, 70);
        const blob = await new Promise((r) => canvas.toBlob(r));
        data.items.add(new File([blob], name + ".png", { type: "image/png" }));
      }
      form.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const files = page.locator(".file-preview");
    await files.nth(1).waitFor({ timeout: 50000 });
    assert.match(
      await files.first().locator("textarea").inputValue(),
      /April/i,
    );
    await page.getByLabel("Remove attachment").first().click();
    assert.match(await files.first().locator("textarea").inputValue(), /June/i);
    await page.route("**/upload?*", (route) => route.abort(), { times: 1 });
    await page.locator(".composer").evaluate((form) => {
      const data = new DataTransfer();
      data.items.add(
        new File(["sample data"], "drop.txt", { type: "text/plain" }),
      );
      form.dispatchEvent(
        new DragEvent("drop", {
          dataTransfer: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await page.getByText("Retry upload").click();
    await files.nth(1).waitFor();
    assert.match(
      await files.last().locator("textarea").inputValue(),
      /sample data/,
    );
    await page.getByLabel("Remove attachment").first().click();
    await page.getByLabel("Remove attachment").first().click();
    console.log(
      "Two pasted PNGs, local Vision extraction, removal and dropped file retry passed",
    );
  }
  async function checkAdd(window) {
    await window.getByRole("button", { name: "Add", exact: true }).click();
    assert.deepEqual(
      await window
        .locator(".add-sheet button:not([aria-label])")
        .evaluateAll(nodes => nodes.map(n => n.innerText.split(/⌘|Ctrl/)[0].trim())),
      ["Attach files", "Point and chat", "Teach a task"],
    );
    await window.keyboard.press("Escape");
    await window.locator(".add-sheet").waitFor({ state: "detached" });
  }
  await checkAdd(page);
  await page.context().setOffline(true);
  try {
    await checkAdd(page);
  } finally {
    await page.context().setOffline(false);
  }
  const initial = await list();
  const run = randomUUID(),
    note = randomUUID();
  const second = await page.context().browser().newPage();
  await second.goto(pathToFileURL(path + "open.html").href);
  await second.locator(".composer").waitFor();
  const db = await connect();
  try {
    const membership = randomUUID();
    await db.query(
      "INSERT INTO team_plans(id,source,goal,members,steps,state) VALUES($1,'main','test handoff',ARRAY['main','scout'],'[]','paused')",
      [membership],
    );
    const scout = initial.bots.find((b) => b.id === "scout");
    assert.equal(
      (
        await call("scout", {
          op: "trash",
          layout: initial.revision,
          generation: scout.generation,
          revision: scout.identity_revision,
        })
      ).status,
      423,
    );
    await db.query("DELETE FROM team_plans WHERE id=$1", [membership]);
    assert.equal(
      (
        await request("/send?conversation=main", {
          id: note,
          text: "/save waiting",
        })
      ).status,
      202,
    );
    assert.equal(
      (
        await request("/send?conversation=scout", {
          id: run,
          text: "Explain how to make a paper airplane in twenty detailed steps.",
        })
      ).status,
      202,
    );
    for (let n = 0; n < 100; n++) {
      if (
        (
          await db.query("SELECT FROM runs WHERE id=$1 AND status='running'", [
            run,
          ])
        ).rowCount
      )
        break;
      await delay(50);
    }
    assert.equal(
      (
        await db.query("SELECT FROM runs WHERE id=$1 AND status='running'", [
          run,
        ])
      ).rowCount,
      1,
    );
    await checkAdd(page);
    const move = {
      op: "move",
      target: "main",
      after: false,
      revision: initial.revision,
    };
    const moved = await call("scout", move);
    assert.equal(moved.status, 200);
    assert.equal((await call("scout", move)).status, 409);
    for (const window of [page, second]) {
      await window.reload();
      await window
        .locator('.chief[data-placement="scout"]')
        .waitFor({ timeout: 5000 });
    }
    for (const [id, stop] of [
      ["scout", run],
      ["main", note],
    ]) {
      const roster = await list();
      const bot = roster.bots.find((b) => b.id === id);
      const payload = {
        op: "trash",
        generation: bot.generation,
        revision: bot.identity_revision,
        layout: roster.revision,
      };
      if (roster.featured === id) {
        // The main bot refuses, even with consent. An older workspace may have
        // no main bot, so its bots can all be deleted.
        assert.equal((await call(id, { ...payload, stop })).status, 424);
        await db.query("UPDATE roster_settings SET featured=NULL");
      }
      assert.equal(
        (await call(id, { ...payload, stop: randomUUID() })).status,
        409,
      );
      assert.equal((await call(id, { ...payload, stop })).status, 200);
    }
    assert.equal((await list()).bots.length, 0);
    const orphan = randomUUID();
    mkdirSync(path + orphan);
    writeFileSync(path + orphan + "/retired", "synthetic");
    writeFileSync(path + "outside", "preserve");
    // Reproduce a committed retirement whose file cleanup never ran.
    const stuck = randomUUID();
    // A directory in place of a vault file must never be recursively removed.
    mkdirSync(path + "vault-" + stuck);
    await db.query("INSERT INTO retired_bots VALUES($1,0),($2,0)", [
      orphan,
      stuck,
    ]);
    await db.end();
    await crash();
    await start();
    assert.ok(!existsSync(path + orphan));
    assert.equal(readFileSync(path + "outside", "utf8"), "preserve");
    assert.equal((await list()).bots.length, 0);
    assert.equal((await list()).cleanupPending, true);
    assert.equal(
      (await (await call("main", { op: "retryCleanup" })).json())
        .cleanupPending,
      true,
    );
    rmdirSync(path + "vault-" + stuck);
    assert.equal(
      (await (await call("main", { op: "retryCleanup" })).json())
        .cleanupPending,
      false,
    );
    console.log(
      "Blocked vault cleanup survived startup and retried after repair",
    );
    const recovered = await connect();
    try {
      assert.equal(
        (await recovered.query("SELECT FROM retired_bots")).rowCount,
        0,
      );
      for (const [id, status] of [
        [run, "cancelled"],
        [note, "denied"],
      ]) {
        assert.equal(
          (await recovered.query("SELECT status FROM runs WHERE id=$1", [id]))
            .rows[0].status,
          status,
        );
        assert.equal(
          (
            await recovered.query(
              "SELECT kind FROM events WHERE run=$1 ORDER BY seq DESC LIMIT 1",
              [id],
            )
          ).rows[0].kind,
          status,
        );
      }
    } finally {
      await recovered.end();
    }
    console.log(
      "Two-window reorder, stale stop refusal, Scout-first deletion, cancellation, pending approval and interrupted cleanup passed",
    );
  } finally {
    await db.end().catch(() => {});
    await second.close();
  }
}
