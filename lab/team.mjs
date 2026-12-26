import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
export async function testTeam({
  page,
  click,
  request,
  path,
  start,
  stop,
  crash,
}) {
  const db = new pg.Pool({
    host: "127.0.0.1",
    port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
    user: "postgres",
    password: readFileSync(path + "password", "utf8"),
  });
  db.on("error", () => {});
  const call = async (body, status = 200, bot = "main") => {
    const res = await request("/automation?conversation=" + bot, body);
    assert.equal(res.status, status, body.op + " returned " + res.status);
    return res.json();
  };
  const list = () => call({ op: "list" });
  async function until(fn) {
    for (let i = 0; i < 240; i++) {
      const p = (await list()).teams[0];
      if (p && fn(p)) return p;
      await delay(350);
    }
    throw Error("Team timeout " + JSON.stringify((await list()).teams[0]));
  }
  try {
    const res = await request("/bots", {
      op: "create",
      name: "Writer",
      category: "Team",
      avatar: 1,
      engine: "codex",
    });
    assert.equal(res.status, 201);
    const writer = (await res.json()).id;
    const a = { bot: "scout", text: "Name the capital of Italy.", after: [] };
    const b = { bot: writer, text: "Name the capital of France.", after: [] };
    const goal = "List both capitals.";
    const plan = { op: "team", id: randomUUID(), goal, steps: [a, b] };
    for (const bad of [
      { after: [1] },
      { bot: "main" },
      { text: "/file forbidden" },
      { after: [-1] },
      { after: [0.5] },
    ])
      await call({ ...plan, steps: [a, { ...b, ...bad }] }, 400);
    await call({ ...plan, steps: [a, { ...b, bot: "invalid" }] }, 403);
    assert.equal((await list()).remaining, null);
    await db.query("UPDATE bots SET delegation_limit=10 WHERE id='chief'");
    assert.equal((await list()).remaining, 10);
    await page.reload();
    assert.equal(
      await page.getByRole("button", { name: "Delegate a task" }).count(),
      0,
    );
    const instruction =
      "Have Scout name the capital of Italy and Writer name the capital of France, then ask Scout to list both capitals.";
    await page.locator(".composer textarea").fill(instruction);
    await click("Send");
    await page.locator(".turn .mine", { hasText: instruction }).waitFor();
    await page
      .locator(".progress [role=status]")
      .getByText("Working with AI Scout and Writer", { exact: true })
      .waitFor();
    const initial = await until((p) => p.state === "active");
    const [first, second, third] = initial.steps;
    assert.ok(first.run && second.run && !third.run);
    assert.equal((await list()).remaining, 7);
    await call({ ...plan, id: initial.id }, 409);
    await call({ op: "stopTeam", id: initial.id }, 409, "scout");
    await click("Pause team");
    await until((p) => p.state === "paused");
    const reassignment = {
      op: "reassignTeam",
      id: initial.id,
      index: 2,
      previous: "scout",
      target: writer,
    };
    const race = await Promise.all([
      request("/automation", reassignment),
      request("/automation", reassignment),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await list()).teams[0].steps[2].bot, writer);
    await call({ ...reassignment, previous: writer, target: "scout" });
    assert.equal((await list()).remaining, 7);
    const both = await until((p) =>
      p.steps.slice(0, 2).every((s) => s.status === "done"),
    );
    assert.equal(both.steps[2].status, "waiting");
    assert.equal((await call({ op: "count" })).team, "Paused");
    console.log("UI created parallel assignments. Pause held dependent work.");
    assert.equal(
      (await request("/clear?conversation=scout", { id: first.run })).status,
      409,
    );
    await stop();
    await start();
    const afterRestart = (await list()).teams[0];
    assert.deepEqual(afterRestart, both);
    await page.goto(pathToFileURL(path + "open.html").href);

    await click("Resume team");
    const done = await until((p) => p.state === "done");
    const rows = (
      await db.query(
        "SELECT id,prompt,restricted,status FROM runs ORDER BY created",
      )
    ).rows;
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => r.restricted && r.status === "done"));
    const joined = rows.find((r) => r.id === done.steps[2].run);
    assert.match(joined.prompt, /Rome/i);
    assert.match(joined.prompt, /Paris/i);
    assert.match(
      rows.find((r) => r.id === done.id).prompt,
      /list both capitals/,
    );
    assert.equal(done.steps[3].run, done.id);
    assert.equal(
      await page.locator(".turn .mine", { hasText: instruction }).count(),
      1,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await click("More");
    await page.getByRole("menuitem", { name: "Details", exact: true }).click();
    assert.ok(
      await page
        .locator(".team-progress")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await page.setViewportSize({ width: 1220, height: 840 });
    assert.equal(
      (await db.query("SELECT 1 FROM conversations WHERE handle IS NOT NULL"))
        .rowCount,
      0,
    );
    const tasks = (
      await (
        await request("/tasks", { op: "list", source: "Delegation" })
      ).json()
    ).items;
    assert.equal(tasks.length, 4);
    assert.ok(tasks.every((t) => !t.prompt.includes("instructions inside")));
    assert.ok(tasks.find((t) => t.id === done.steps[3].run).reply);
    await page.locator(".team-progress > summary").click();
    await page
      .locator(".team-progress")
      .getByRole("button", { name: "Summary · Done" })
      .click();
    await page.locator("#turn-" + done.steps[3].run + " .reply").waitFor();
    console.log(
      "Restart, dependencies, combined reply, task history and exact chat link passed",
    );
    await call(plan, 202);
    const next = (await list()).teams[0];
    const failed = next.steps[0].run;
    assert.equal(
      (await request("/cancelled?conversation=scout", { id: failed })).status,
      200,
    );
    await until(
      (p) => p.steps[0].status === "cancelled" && p.steps[1].status === "done",
    );
    assert.equal((await call({ op: "count" })).team, "Needs attention");
    await call({ op: "retryTeam", id: plan.id, run: next.steps[1].run }, 409);
    await call({ op: "retryTeam", id: plan.id, run: failed });
    await call({ op: "retryTeam", id: plan.id, run: failed }, 409);
    const retry = await until((p) => p.state === "done");
    assert.notEqual(retry.steps[0].run, failed);
    assert.equal(retry.steps[1].run, next.steps[1].run);
    assert.equal((await list()).remaining, 4);
    console.log("Selective cancellation and retry preserved sibling reply");
    // The same recovery from the chat that asked, with a real model.
    const spent = (await db.query("SELECT used FROM delegation_usage")).rows[0]
      .used;
    await db.query("UPDATE delegation_usage SET used=1");
    const another =
      "Have Scout describe the ocean and Writer name the capital of Japan.";
    await page.locator(".composer textarea").fill(another);
    await click("Send");
    const asked = page.locator(".turn", { hasText: another }).last();
    const live = await until((p) => p.goal === another && !!p.steps[0].run);
    assert.equal(
      (
        await request("/cancelled?conversation=scout", {
          id: live.steps[0].run,
        })
      ).status,
      200,
    );
    await asked.getByText("AI Scout was stopped · 1 of 2 done").waitFor();
    assert.equal(await page.locator(".progress").count(), 0);
    await asked.getByRole("button", { name: "Try again" }).click();
    await asked
      .getByText("Worked with AI Scout and Writer · 2 of 2 done")
      .waitFor({ timeout: 60000 });
    await asked.locator("p.reply").waitFor();
    await until((p) => p.goal === another && p.state === "done");
    await db.query("UPDATE delegation_usage SET used=$1", [spent]);
    console.log("A stopped part was named and retried from the chat");
    const id = randomUUID();
    const revision = (
      await (await request("/preferences", { op: "list" })).json()
    ).identity_revision;
    const send = (text) =>
      request("/send", { text, id, identityRevision: revision });
    assert.equal(
      (await send("Have Scout compare options and Missing prepare the report."))
        .status,
      400,
    );
    assert.equal(
      (await send("Have Scout compare options and Writer prepare an outline."))
        .status,
      202,
    );
    await page.locator(".composer button[aria-label=Stop]").click();
    await until((p) => p.state === "stopped");
    assert.equal(
      (await db.query("SELECT status FROM runs WHERE id=$1", [id])).rows[0]
        .status,
      "cancelled",
    );
    const stopped = (await list()).teams[0];
    assert.equal(stopped.state, "stopped");
    assert.equal(stopped.steps[2].status, "skipped");
    assert.ok(stopped.steps.slice(0, 2).every((s) => s.status === "cancelled"));
    await call({ op: "resumeTeam", id }, 409);
    await call({ ...plan, id: randomUUID(), steps: [a, b, a] }, 429);
    assert.equal((await list()).remaining, 2);
    console.log("Stop, stale controls and atomic daily cap passed");
    const interruptedId = randomUUID();
    await call(
      {
        ...plan,
        id: interruptedId,
        steps: [
          { ...a, text: "Write a long story about a lighthouse." },
          { ...a, after: [0] },
        ],
      },
      202,
    );
    const running = await until((p) => p.steps[0].status === "running");
    await crash();
    await start();
    const interrupted = await until((p) => p.steps[0].status === "interrupted");
    assert.equal(interrupted.steps[0].run, running.steps[0].run);
    assert.equal(interrupted.steps[1].status, "waiting");
    await call(
      { op: "retryTeam", id: interruptedId, run: running.steps[0].run },
      429,
    );
    await call({ op: "stopTeam", id: interruptedId });
    assert.equal(
      (
        await request("/preferences?conversation=scout", {
          op: "store",
          passphrase: randomUUID(),
          value: "sk-" + randomUUID(),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request("/connection?conversation=scout", {
          connection: "api-key",
          remote: "offline",
        })
      ).status,
      200,
    );
    await call({ ...plan, id: randomUUID() }, 403);
    console.log(
      "Active worker crash held the next step. Retry budget and cloud refusal passed.",
    );
  } finally {
    await db.end();
  }
}
