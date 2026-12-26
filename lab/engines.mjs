import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { setEngine } from "./engine.mjs";
export async function testEngines({ page, click, request, path, start, stop }) {
  const connect = async () => {
    const client = new Client({
      host: "127.0.0.1",
      port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
      user: "postgres",
      database: "postgres",
      password: readFileSync(path + "password", "utf8"),
    });
    await client.connect();
    return client;
  };
  let db = await connect();
  const post = async (route, body, status = 200) => {
    const response = await request(route, body);
    assert.equal(response.status, status, route + " status " + response.status);
    return response.json();
  };
  async function result(bot, id, pause = 150) {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const row = (
        await db.query(
          `SELECT r.status,c.handle,r.input_tokens,r.restricted,
 (SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text') AS reply,
 (SELECT value FROM events WHERE run=r.id AND kind='receipt') AS receipt FROM runs r JOIN conversations c ON r.conversation=c.id WHERE c.id=$1 AND r.id=$2`,
          [bot, id],
        )
      ).rows[0];
      if (row && !["running", "queued"].includes(row.status)) {
        assert.equal(row.status, "done", bot + " status " + row.status);
        assert.ok(row.reply && row.input_tokens > 0);
        return row;
      }
      await delay(pause);
    }
    throw Error("Turn timed out");
  }
  try {
    for (const bot of ["main", "scout"]) {
      if (bot === "scout") await setEngine(path, bot, "hermes");
      const route = "/tool-turn?conversation=" + bot;
      const tool = (
        await post("/integrations?conversation=" + bot, {
          action: "install",
          provider: "clock",
        })
      ).items[0];
      const fields = {
        id: randomUUID(),
        text: "What year does the clock show? Answer with the year only.",
        approved: true,
        identityRevision: (
          await post("/preferences?conversation=" + bot, { op: "list" })
        ).identity_revision,
        integration: tool.id,
        revision: tool.revision,
      };
      await post(route, { ...fields, approved: false }, 403);
      await post(route, { ...fields, revision: randomUUID() }, 409);
      assert.equal(
        (await db.query("SELECT 1 FROM runs WHERE id=$1", [fields.id]))
          .rowCount,
        0,
      );
      if (bot === "main") {
        await page.getByLabel("Message Chief of Staff").fill("Use a tool");
        await click("Send");
        await page
          .getByLabel("Tool", { exact: true })
          .selectOption(tool.revision);
        const review = "/tool-review?conversation=main";
        const pending = async () =>
          (await post(review, { op: "pending" })).review;
        await page.getByPlaceholder("Ask about the result").waitFor();
        const draft = await pending();
        assert.equal(draft.revision, fields.revision);
        assert.equal(
          (await post("/tool-review?conversation=scout", { op: "pending" }))
            .review,
          undefined,
        );
        await post(review, { op: "cancel", id: draft.id, previous: null }, 409);
        await db.end();
        await stop();
        await start();
        db = await connect();
        assert.deepEqual(await pending(), draft);
        await page.goto(pathToFileURL(path + "open.html").href);
        await page.getByPlaceholder("Ask about the result").waitFor();
        await page
          .locator(".action-card")
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await page
          .getByPlaceholder("Ask about the result")
          .waitFor({ state: "detached" });
        assert.equal(await pending(), undefined);
        await post(route, { ...fields, id: draft.id, review: draft.id }, 409);
        assert.equal(
          (await db.query("SELECT FROM runs WHERE id=$1", [draft.id])).rowCount,
          0,
        );
        const expired = (
          await post(review, {
            op: "start",
            source: "Use a tool",
            identityRevision: fields.identityRevision,
          })
        ).review;
        await post(review, {
          op: "choose",
          id: expired.id,
          revision: tool.revision,
          previous: null,
        });
        await db.query(
          "UPDATE tool_reviews SET expires=now()-interval '1 minute'",
        );
        await post(
          route,
          { ...fields, id: expired.id, review: expired.id },
          409,
        );
        assert.equal(await pending(), undefined);
        await page
          .getByLabel("Message Chief of Staff")
          .fill("Use Workspace clock");
        await click("Send");
        await page.getByPlaceholder("Ask about the result").fill(fields.text);
        console.log(
          "Inline tool review, restart, account binding, cancellation and expiry passed",
        );
        const response = page.waitForResponse((r) =>
          r.url().includes("/tool-turn"),
        );
        await click("Run once");
        assert.equal((await response).status(), 202);
        assert.equal(await pending(), undefined);
        fields.id = (
          await db.query("SELECT id FROM runs WHERE conversation='main'")
        ).rows[0].id;
        // What came back is kept among the reply's details.
        const panel = "#answer-" + fields.id;
        await page
          .locator(panel)
          .waitFor({ state: "attached", timeout: 60000 });
        assert.match(
          await page.locator(panel + " .steps").textContent(),
          /\d{4}-\d\d-\d\dT/,
        );
      } else await post(route, fields, 202);
      const turn = await result(bot, fields.id);
      assert.ok(turn.restricted);
      assert.equal(turn.handle, null);
      assert.match(turn.receipt, /\d{4}-\d\d-\d\dT/);
      await post(route, fields, 409);
      console.log(
        bot,
        "approved native clock, receipt and local answer passed",
        turn.reply.slice(0, 40),
      );
    }
    const tools = await post("/tasks", { op: "list", source: "Tool" });
    assert.equal(tools.items.length, 2);
    assert.ok(tools.items.every((t) => t.source === "Tool"));
    const direct = page.waitForResponse((r) => r.url().includes("/tool-turn"));
    await page
      .getByLabel("Message Chief of Staff")
      .fill("Use Workspace clock to check the time");
    await click("Send");
    const approved = await direct;
    assert.equal(approved.status(), 202);
    const intent = approved.request().postDataJSON();
    assert.equal(intent.id, intent.review);
    assert.ok((await result("main", intent.id)).receipt);
    assert.equal(await page.getByLabel("Review tool access").count(), 0);
    console.log(
      "Explicit, already verified local clock query completed directly",
    );
    const bots = new Map();
    for (const engine of ["claude", "gemini", "opencode"]) {
      const { id: bot } = await post(
        "/bots",
        {
          op: "create",
          name: "Session " + engine,
          engine,
          avatar: 1,
          category: "Sessions",
        },
        201,
      );
      const id = randomUUID();
      await post(
        "/send?conversation=" + bot,
        { id, text: "Capital of France? Reply with only the city name." },
        202,
      );
      const first = await result(bot, id);
      assert.match(first.reply, /Paris/i);
      assert.match(
        first.handle,
        engine === "opencode" ? /^ses_/ : /^[a-f0-9-]{36}$/,
      );
      bots.set(bot, { engine, handle: first.handle });
    }
    await db.end();
    await stop();
    await start();
    db = await connect();
    for (const [bot, { engine, handle }] of bots) {
      const id = randomUUID();
      await post(
        "/send?conversation=" + bot,
        { id, text: "Capital of Italy? Reply with only the city name." },
        202,
      );
      const second = await result(bot, id);
      assert.match(second.reply, /Rome/i);
      assert.equal(second.handle, handle);
      console.log(engine, "retained native session after restart");
    }
    // A reply counts as done before its process has closed. Changing the engine
    // right then must still work the first time. Hermes closes the slowest.
    const { id: closing } = await post(
      "/bots",
      {
        op: "create",
        name: "Closing",
        engine: "hermes",
        avatar: 1,
        category: "Sessions",
      },
      201,
    );
    const last = randomUUID();
    await post(
      "/send?conversation=" + closing,
      { id: last, text: "Capital of France? Reply with only the city name." },
      202,
    );
    await post("/engine?conversation=" + closing, { engine: "codex" }, 409);
    await result(closing, last, 5);
    const asked = Date.now();
    await post("/engine?conversation=" + closing, { engine: "codex" });
    console.log(
      "Engine changed on the first try as the reply finished",
      Date.now() - asked + " ms",
    );
    const prefs = (op, provider, value, status = 200) =>
      post(
        "/preferences",
        { op, provider, value, passphrase: "disposable-test-only" },
        status,
      );
    const key = "sk-ant-disposable-fixture";
    await prefs("store", "api-key", key, 400);
    await prefs("store", "anthropic", key);
    await prefs("store", "api-key", "sk-disposable-fixture");
    await prefs("lock", "api-key");
    const state = await prefs("list");
    assert.ok(state.keys.anthropic.unlocked && !state.keys["api-key"].unlocked);
    assert.equal(
      (await post("/preferences?conversation=scout", { op: "list" })).keys
        .anthropic.stored,
      false,
    );
    await prefs("discover", "anthropic", undefined, 403);
    await page.goto(pathToFileURL(path + "open.html").href);
    await page
      .locator(".model-chip", { hasText: "Qwen 2.5" })
      .first()
      .waitFor();
    // A list that can't be loaded says why, and the next look gets it.
    const dialog = page.getByRole("dialog", { name: "Choose a model" });
    const errors = ["access", "limited", "empty"];
    await page.route("**/preferences?*", async (route) => {
      const input = route.request().postDataJSON();
      if (input.op !== "discover") return route.continue();
      assert.equal(input.provider, "anthropic");
      if (errors.length)
        return route.fulfill({
          status: 502,
          json: { catalog: errors.shift() },
        });
      await route.fulfill({ json: { models: [{ id: "test-model" }] } });
    });
    const look = async () => {
      await page.waitForTimeout(300);
      await click("Review model and connection");
      await dialog.getByRole("tab", { name: "Anthropic API" }).click();
    };
    for (const text of [
      "denied access",
      "limiting requests",
      "doesn’t list any models",
    ]) {
      await look();
      await dialog.getByText(text).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
    await look();
    await dialog.getByRole("option", { name: "test-model" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page
      .getByText(/^Cloud · /)
      .first()
      .waitFor();
    await page.locator(".composer textarea").fill("No remote inference");
    await click("Send");
    await page
      .getByText("This reply didn’t finish", { exact: false })
      .first()
      .waitFor();
    assert.equal(await dialog.count(), 0);
    console.log(
      "Connection picker and sending without a question passed with a fixture catalog",
    );
    const generation = (await post("/bots", { op: "list" })).bots.find(
      (b) => b.id === "main",
    ).generation;
    await post(
      "/send",
      {
        generation,
        id: randomUUID(),
        text: "No remote inference",
        identityRevision: state.identity_revision,
      },
      403,
    );
    await prefs("forget", "anthropic");
    const after = await prefs("list");
    assert.ok(!after.keys.anthropic.stored && after.keys["api-key"].stored);
    console.log("Per-provider vault, bot scopes and cloud consent passed");
    // Continue with ChatGPT, right in the menu, with a stand-in account.
    const account = { canLogin: true, subscription: false, signing: false };
    const steps = [];
    await page.route("**/preferences?*", async (route) => {
      const { op, provider } = route.request().postDataJSON();
      if (op === "accounts") {
        const answer = await (await route.fetch()).json();
        return route.fulfill({ json: { ...answer, ...account } });
      }
      if (op === "discover" && provider !== "chatgpt") return route.abort();
      steps.push(op);
      if (op === "signin") account.signing = true;
      if (op === "discover")
        return route.fulfill({
          json: { models: [{ id: "gpt-6.2-sol" }, { id: "gpt-5.5" }] },
        });
      return route.fulfill({ status: 202, json: {} });
    });
    await page.waitForTimeout(300);
    await click("Review model and connection");
    await dialog.getByRole("tab", { name: "ChatGPT" }).click();
    await click("Continue with ChatGPT");
    await dialog.getByText(/Finish on OpenAI’s page/).waitFor();
    Object.assign(account, { signing: false, subscription: true });
    // The models take the place of the button by themselves.
    await dialog.getByRole("option", { name: "GPT-6.2 Sol" }).waitFor();
    assert.deepEqual(steps, ["signin", "discover"]);
    await page.unroute("**/preferences?*");
    await page.goto("about:blank");
    await page.goto(pathToFileURL(path + "open.html").href);
    console.log("Continue with ChatGPT passed with a stand-in account");
    // An older workspace can hold bots on an engine this computer lacks. They
    // move by themselves, keeping their chat and model connection.
    const old = [];
    for (const name of ["Older local", "Older cloud"]) {
      const { id } = await post(
        "/bots",
        {
          op: "create",
          name,
          engine: "hermes",
          avatar: 1,
          category: "Sessions",
        },
        201,
      );
      const run = randomUUID();
      const text = "Capital of France? Reply with only the city name.";
      await post("/send?conversation=" + id, { id: run, text }, 202);
      await result(id, run);
      await post("/integrations?conversation=" + id, {
        action: "install",
        provider: "clock",
      });
      old.push(id);
    }
    await db.query(
      "UPDATE bots SET auth='anthropic',remote_model='test-model' FROM conversations c WHERE c.bot=bots.id AND c.id=$1",
      [old[1]],
    );
    // Leave the local bot with a waiting message, a follow-up and a paused team,
    // as an update that interrupts work would.
    const waiting = randomUUID(),
      follow = randomUUID();
    const question = "Capital of Japan? Reply with only the city name.";
    await db.query(
      `INSERT INTO team_plans(id,source,goal,members,steps,state)
       VALUES(gen_random_uuid(),'main','Paused work',ARRAY['main',$1::text],
         jsonb_build_array(jsonb_build_object('bot',$1::text,'text','Paused step','after','[]'::jsonb)),'paused')`,
      [old[0]],
    );
    await db.query(
      `INSERT INTO runs(id,prompt,status,conversation,engine,model,identity_revision,auth)
       SELECT $1,$2,'queued',c.id,b.engine,b.model,b.identity_revision,'none'
       FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.id=$3`,
      [waiting, question, old[0]],
    );
    await db.query(
      `INSERT INTO followups(id,conversation,generation,revision,prompt)
       SELECT $1,c.id,c.generation,b.identity_revision,'Capital of Spain? Reply with only the city name.'
       FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.id=$2`,
      [follow, old[0]],
    );
    await db.end();
    await stop();
    const { HOME } = process.env;
    process.env.HOME = resolve(path);
    try {
      await start();
    } finally {
      process.env.HOME = HOME;
    }
    db = await connect();
    const moved = await post("/bots", { op: "list" });
    assert.equal(moved.engines.find((e) => e.id === "hermes").installed, false);
    assert.ok(moved.bots.every((b) => b.engine !== "hermes"));
    const [local, cloud] = old.map((id) => moved.bots.find((b) => b.id === id));
    assert.equal(local.auth, "none");
    assert.deepEqual(
      [cloud.auth, cloud.remote_model],
      ["anthropic", "test-model"],
    );
    assert.match((await result(local.id, waiting)).reply, /Tokyo/i);
    while (
      !(await db.query("SELECT FROM runs WHERE id=$1", [follow])).rowCount
    ) {
      const { rows } = await db.query(
        "SELECT blocked FROM followups WHERE id=$1",
        [follow],
      );
      assert.ok(!rows[0]?.blocked);
      await delay(100);
    }
    assert.match((await result(local.id, follow)).reply, /Madrid/i);
    assert.deepEqual(
      (
        await db.query(
          "SELECT DISTINCT engine FROM runs WHERE id=ANY($1::uuid[])",
          [[waiting, follow]],
        )
      ).rows,
      [{ engine: "codex" }],
    );
    for (const [id, runs] of [
      [local.id, 3],
      [cloud.id, 1],
    ]) {
      const { rows } = await db.query(
        `SELECT (SELECT count(*)::int FROM runs WHERE conversation=$1) AS runs,
           (SELECT bool_or(enabled) FROM integrations WHERE conversation=$1) AS enabled`,
        [id],
      );
      assert.deepEqual(rows, [{ runs, enabled: false }]);
    }
    const next = randomUUID();
    await post(
      "/send?conversation=" + local.id,
      {
        id: next,
        text: "Capital of Italy? Reply with only the city name.",
        generation: local.generation,
      },
      202,
    );
    assert.match((await result(local.id, next)).reply, /Rome/i);
    console.log(
      "Bots on a missing engine moved with their chat, waiting message and follow-up",
    );
  } finally {
    await db.end();
  }
}
