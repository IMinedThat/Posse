import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setEngine } from "./engine.mjs";
export async function daily({ page, click, request, path, start, stop }) {
  const list = async () => (await request("/bots", { op: "list" })).json();
  const initial = await list();
  assert.equal(initial.bots.length, 2);
  assert.equal(initial.engines.length, 5);
  const keys = [];
  for (const engine of initial.engines) {
    if (!engine.installed) {
      console.log("Missing", engine.label);
      continue;
    }
    const name = "Writer " + engine.id;
    await click("Create");
    await click("New bot");
    await page.getByPlaceholder("Bot name").fill(name);
    await click("Create bot");
    const input = page.getByLabel("Message " + name);
    await input.waitFor();
    await page.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
    const bot = (await list()).bots.find((b) => b.name === name);
    assert.equal(bot.engine, "codex");
    await setEngine(path, bot.id, engine.id);
    keys.push(bot.id);
    await input.fill("Answer in one word. What is the capital of France?");
    await click("Send");
    await page
      .locator(".turn p.reply")
      .filter({ hasText: /Paris/i })
      .waitFor({ timeout: 60000 });
    await page.waitForFunction(
      () => !document.querySelector('.composer button[aria-label="Stop"]'),
    );
    const usage = await page.waitForFunction(async (bot) => {
      const p = await (
        await fetch("/preferences?conversation=" + bot, {
          method: "POST",
          headers: { authorization: "Bearer " + sessionStorage.workspace },
          body: '{"op":"list"}',
        })
      ).json();
      return p.usage[0]?.input && p.usage[0];
    }, bot.id);
    const u = await usage.jsonValue();
    assert.ok(+u.input > 0 && +u.output > 0);
    assert.equal(+u.estimate, 0);
    console.log(engine.label, "live chat passed", u.input, u.output);
  }
  const id = keys.at(-1),
    suffix = "?conversation=" + id;
  const prefs = (op, fields = {}) =>
    request("/preferences" + suffix, { op, ...fields });
  const get = async () => (await prefs("list")).json();
  const original = await get();
  await click("Bot settings");
  await click("Memory & teamwork");
  await page.getByLabel("Bot memory").fill("My favorite color is teal.");
  await click("Save memory");
  await page.getByRole("button", { name: "Change avatar" }).waitFor();
  await click("Close");
  assert.equal((await get()).memory, "My favorite color is teal.");
  assert.equal(
    (
      await prefs("memory", {
        value: "stale",
        revision: original.identity_revision,
      })
    ).status,
    409,
  );
  assert.equal(
    (await (await request("/preferences", { op: "list" })).json()).memory,
    "",
  );
  const value = "sk-" + randomUUID(),
    passphrase = randomUUID();
  assert.equal((await prefs("store", { passphrase, value })).status, 200);
  assert.equal(statSync(path + "vault-" + id).mode & 511, 384);
  assert.ok(!readFileSync(path + "vault-" + id).includes(value));
  assert.ok(!JSON.stringify(await get()).includes(value));
  const connection = {
    connection: "api-key",
    remote: "test-only",
    inputRate: 1,
    outputRate: 2,
  };
  assert.equal((await request("/connection" + suffix, connection)).status, 200);
  await page
    .getByText(/^Cloud · /)
    .first()
    .waitFor();
  // Connecting was the permission, so a message goes without another question.
  // Test workspaces stop short of the provider itself.
  const field = page.locator(".composer textarea");
  await field.fill("Do not transmit");
  await click("Send");
  await page
    .getByText("This reply didn’t finish", { exact: false })
    .first()
    .waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await stop();
  await start();
  await page.goto(pathToFileURL(path + "open.html").href);
  const settings = await get();
  assert.equal(settings.keys["api-key"].stored, true);
  assert.equal(settings.keys["api-key"].unlocked, false);
  assert.equal(settings.memory, "My favorite color is teal.");
  assert.deepEqual(settings.usage.map((u) => [u.auth, u.measured]).sort(), [
    ["api-key", "0"],
    // Its hello and one answer.
    ["none", "2"],
  ]);
  assert.deepEqual(
    (await list()).bots.slice(2).map((b) => b.id),
    keys,
  );
  assert.equal(
    (await prefs("unlock", { passphrase: randomUUID() })).status,
    403,
  );
  assert.equal((await prefs("unlock", { passphrase })).status, 200);
  const bot = (await list()).bots.at(-1);
  assert.equal(
    (
      await request("/send" + suffix, {
        id: randomUUID(),
        text: "blocked",
        generation: bot.generation,
        identityRevision: settings.identity_revision,
      })
    ).status,
    403,
  );
  assert.equal((await prefs("forget")).status, 200);
  assert.equal((await get()).keys["api-key"].stored, false);
  assert.equal(
    (
      await request("/connection" + suffix, {
        connection: "none",
        generation: bot.generation,
      })
    ).status,
    200,
  );
  await page.locator("aside button.row", { hasText: bot.name }).click();
  await page.locator(".turn p.reply", { hasText: /Paris/i }).waitFor();
  await click("Bot settings");
  await page.locator('[data-page="Model"]').click();
  await click("Usage");
  await page.getByText("All retained runs of this bot").click();
  await page.getByText(/2 measured/).waitFor();
  await click("Close");
  await page
    .locator(".composer textarea")
    .fill("Ask Writer codex to name one city in Spain.");
  await click("Send");
  const plan = page.locator(".team-progress");
  await plan.getByText(/Completed/).waitFor({ timeout: 90000 });
  await plan.locator("summary").click();
  await plan.getByRole("button", { name: "Summary · Done" }).waitFor();
  const state = await (
    await request("/automation" + suffix, { op: "list" })
  ).json();
  assert.equal(state.teams[0].steps[0].bot, keys[0]);
  await plan.getByRole("button", { name: "Writer codex · Done" }).click();
  await page.getByLabel("Message Writer codex").waitFor();
  console.log("Custom delegation and return summary passed");
  console.log(
    "Memory, history, usage, credential locking, consent and local return passed",
  );
}
