import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
export async function personal({
  request,
  path,
  origin,
  page,
  start,
  stop,
  recover,
}) {
  const connect = async () => {
    const c = new pg.Client({
      host: "127.0.0.1",
      port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
      user: "postgres",
      database: "postgres",
      password: readFileSync(path + "password", "utf8"),
    });
    await c.connect();
    return c;
  };
  let c = await connect();
  const prefs = async (op, options = {}) => {
    const r = await request("/preferences", { op, ...options });
    assert.equal(r.status, 200);
    return r.json();
  };
  const ask = async (op, options = {}) =>
    (await request("/followups", { op, ...options })).json();
  const note = "I prefer bullet points for reports";
  const task = "Prepare a weekly recap of my projects";
  try {
    const rev = (await prefs("list")).identity_revision;
    await prefs("automaticModel", {
      enabled: true,
      economy: true,
      revision: rev,
    });
    assert.equal(
      (await c.query("SELECT economy FROM bots WHERE id='chief'")).rows[0]
        .economy,
      true,
    );
    assert.equal(
      (
        await request("/preferences", {
          op: "automaticModel",
          enabled: false,
          revision: rev,
        })
      ).status,
      409,
    );
    for (const prompt of [
      note,
      task,
      "I prefer password=example",
      "I prefer restricted facts",
    ]) {
      await c.query(
        `INSERT INTO runs(id,conversation,prompt,status,created,restricted) SELECT gen_random_uuid(),'main',$1,'done',now()-n*interval '2 days',$2 FROM generate_series(0,1) n`,
        [prompt, prompt.includes("restricted")],
      );
    }
    const data = await prefs("list");
    assert.equal(data.suggestions.length, 1);
    assert.equal(data.suggestions[0].uses, 2);
    await c.query(
      "INSERT INTO runs(id,conversation,prompt,status,created) VALUES(gen_random_uuid(),'main',$1,'done',now()-interval '1 day')",
      [task],
    );
    const hint = (await ask("suggest")).suggestion;
    assert.equal(hint.note, task);
    assert.equal(
      (
        await request("/followups?conversation=scout", {
          op: "dismiss",
          id: hint.id,
        })
      ).status,
      409,
    );
    await page.reload();
    await page.getByText(/^Review daily routine/).waitFor();
    await page.getByText("Review task", { exact: true }).click();
    await page
      .getByRole("dialog")
      .locator("textarea")
      .filter({ visible: true })
      .first()
      .waitFor();
    assert.ok(
      (
        await page
          .getByRole("dialog")
          .locator("textarea")
          .evaluateAll((nodes) => nodes.map((n) => n.value))
      ).includes(task),
    );
    await ask("dismiss", { id: hint.id });
    await prefs("remember", {
      note,
      revision: data.identity_revision,
      recipients: ["scout"],
    });
    const saved = await prefs("list");
    assert.equal(saved.suggestions.length, 0);
    assert.equal(
      (
        await (
          await request("/preferences?conversation=scout", { op: "list" })
        ).json()
      ).facts[0].note,
      note,
    );
    await prefs("forgetFact", {
      id: saved.facts[0].id,
      revision: saved.identity_revision,
    });
    await c.end();
    await stop();
    await start();
    c = await connect();
    assert.equal((await prefs("list")).suggestions.length, 0);
    assert.equal((await ask("suggest")).suggestion, undefined);
    const interrupted = randomUUID();
    await c.query(
      "INSERT INTO runs(id,conversation,prompt,status) VALUES($1,'main','interrupted test','running')",
      [interrupted],
    );
    await recover();
    assert.equal(
      (await c.query("SELECT status FROM runs WHERE id=$1", [interrupted]))
        .rows[0].status,
      "interrupted",
    );
    assert.equal((await prefs("list")).suggestions.length, 0);
    console.log(
      "Automatic controller recovery without repeating in-flight work passed",
    );
    const bot = (
      await c.query(
        "UPDATE bots b SET auth='api-key',remote_model='test-only' FROM conversations c WHERE c.bot=b.id AND c.id='scout' RETURNING c.generation,b.identity_revision",
      )
    ).rows[0];
    const send = (text, preferLocal) =>
      request("/send?conversation=scout", {
        text,
        preferLocal,
        id: randomUUID(),
        generation: bot.generation,
        identityRevision: bot.identity_revision,
      });
    assert.equal((await send("Implement this feature", true)).status, 400);
    assert.equal((await send("Hello", false)).status, 403);
    assert.equal((await send("Hello", true)).status, 202);
    let local;
    for (let i = 0; i < 120; i++) {
      local = (
        await c.query(
          "SELECT auth,status,restricted,estimated_usd FROM runs WHERE conversation='scout' AND prompt='Hello'",
        )
      ).rows[0];
      if (local?.status === "done" || local?.status === "error") break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.equal(local.status, "done");
    assert.equal(local.auth, "none");
    assert.equal(local.restricted, true);
    assert.equal(Number(local.estimated_usd), 0);
    console.log(
      "Cloud bot with no usable key answered locally without sharing the turn",
    );
    await (await import("./anywhere.mjs")).anywhere({ c, request, path });
    console.log(
      "Economy CAS, scoped pattern review, sharing, forgetting and restart passed",
    );
  } finally {
    await c.end();
  }
}
