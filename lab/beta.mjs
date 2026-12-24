import pg from "pg";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
export async function beta({ page, click, request, start, stop, path }) {
  const prefs = async (bot = "main", body = { op: "list" }, status = 200) => {
    const r = await request("/preferences?conversation=" + bot, body);
    assert.equal(r.status, status, body.op);
    return r.json();
  };
  const wait = async (fn) => {
    for (let n = 0; n < 200; n++) {
      if (await fn()) return;
      await delay(300);
    }
    throw Error("Timed out");
  };
  const create = await request("/bots", {
    op: "create",
    name: "Writer",
    category: "Writing",
    engine: "codex",
    avatar: 1,
  });
  assert.equal(create.status, 201);
  const writer = (await create.json()).id;
  const endpoint = new URL(page.url()).origin;
  const headers = (await fetch(endpoint)).headers;
  assert.equal(headers.get("referrer-policy"), "no-referrer");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(
    (await fetch(endpoint + "/oauth/connect?state=missing&code=test")).status,
    400,
  );
  const dialog = page.getByRole("dialog");
  await click("Bot settings");
  await click("Memory & teamwork");
  await dialog.getByLabel("New fact").fill("Temporary deadline");
  await dialog.getByLabel("Archive after").selectOption("1");
  await dialog.getByRole("checkbox", { name: "AI Scout" }).check();
  await click("Remember fact");
  await dialog.getByText("Shared with AI Scout").waitFor();
  assert.ok((await prefs("scout")).facts[0].expires);
  await click("Archive fact");
  await dialog.getByText("Archived facts (1)").click();
  assert.deepEqual((await prefs("scout")).facts, []);
  assert.deepEqual((await prefs("scout")).archived, []);
  await click("Restore privately");
  await dialog.getByText("Private", { exact: true }).waitFor();
  assert.deepEqual((await prefs("scout")).facts, []);
  await click("Forget fact");
  await dialog.getByText("Temporary deadline").waitFor({ state: "detached" });
  await dialog.getByLabel("New fact").fill("My project codename is Orchid");
  await dialog.getByRole("checkbox", { name: "AI Scout" }).check();
  await click("Remember fact");
  await dialog.getByText("Shared with AI Scout").waitFor();
  const [fact] = (await prefs("scout")).facts;
  assert.equal(fact.note, "My project codename is Orchid");
  assert.deepEqual((await prefs(writer)).facts, []);
  await prefs(
    "scout",
    {
      op: "forgetFact",
      id: fact.id,
      revision: (await prefs("scout")).identity_revision,
    },
    404,
  );
  await dialog.getByLabel("Choose collaborators automatically").click();
  await wait(async () => (await prefs()).auto_team);
  await click("Close");
  // Without a keychain a key needs a passphrase. One key serves every bot.
  await click("Settings");
  await page.locator(".preferences nav").getByText("Accounts").click();
  const google = page.getByRole("group", { name: "Google Gemini API" });
  await google.getByRole("button", { name: "Add key" }).click();
  await google
    .getByLabel("Google Gemini API key")
    .fill("AIza" + "a".repeat(35));
  await google.getByLabel("Passphrase").fill("disposable fixture");
  await google.getByRole("button", { name: "Connect Google Gemini" }).click();
  await wait(async () => (await prefs()).keys.gemini.unlocked);
  assert.ok((await prefs("scout")).keys.gemini.unlocked);
  await click("Close");
  await click("Marketplace");
  await dialog.getByPlaceholder("Find integrations").fill("Linear");
  await dialog.locator(".connection").first().click();
  // Linear offers Composio first. Reading only goes straight to Linear.
  await dialog.getByRole("button", { name: "Connect read only" }).click();
  await dialog.getByRole("button", { name: "Sign in to Linear" }).waitFor();
  await click("Close");
  await stop();
  await start();
  await page.reload();
  await page.getByText("Qwen 2.5").last().waitFor();
  const settings = await prefs();
  assert.ok(
    settings.auto_team &&
      settings.keys.gemini.stored &&
      !settings.keys.gemini.unlocked,
  );
  assert.equal(settings.facts[0].id, fact.id);
  console.log(
    "Shared knowledge, sibling denial, Google vault restart and Linear preset passed",
  );
  const id = crypto.randomUUID();
  const turn = {
    id,
    identityRevision: (await prefs("scout")).identity_revision,
    text: "What is my project codename? Say just the name.",
  };
  assert.equal((await request("/send?conversation=scout", turn)).status, 202);
  await wait(async () => {
    const tasks = await (
      await request("/tasks", { op: "list", bot: "scout" })
    ).json();
    const row = tasks.items.find((t) => t.id === id);
    if (!row || ["running", "queued"].includes(row.status)) return false;
    assert.equal(row.status, "done");
    assert.match(row.reply, /Orchid/i);
    return true;
  });
  assert.equal((await request("/send?conversation=scout", turn)).status, 200);
  assert.equal(
    (
      await request("/send?conversation=scout", {
        ...turn,
        text: "Different prompt",
      })
    ).status,
    409,
  );
  const history = await (
    await request("/tasks", { op: "list", bot: "scout" })
  ).json();
  const answer = await prefs("scout", { op: "answerInfo", id });
  assert.ok(answer.facts.some((f) => !f.own && /Orchid/i.test(f.note)));
  await prefs("main", { op: "answerInfo", id }, 404);
  await prefs("scout", { op: "usageAlert", value: 10 });
  assert.equal(Number((await prefs("scout")).usage_alert), 10);
  await prefs("scout", { op: "usageAlert", value: -1 }, 400);
  assert.equal(history.items.filter((row) => row.id === id).length, 1);
  console.log(
    "Recipient recalled the shared codename after restart. Identical retry returned the existing turn and conflicting reuse failed.",
  );
  await page
    .locator(".composer textarea")
    .fill("Compare Paris and Rome, then write a one-line travel note.");
  await click("Send");
  const plan = async () =>
    (await (await request("/automation", { op: "list" })).json()).teams[0];
  await wait(async () => (await plan())?.state === "done");
  const p = await plan();
  assert.deepEqual(
    p.steps.map((s) => s.bot),
    ["scout", writer, "main"],
  );
  assert.deepEqual(p.steps[1].after, [0]);
  const options = await page.evaluate(async () =>
    (
      await fetch("/models", {
        headers: { authorization: "Bearer " + sessionStorage.workspace },
      })
    ).json(),
  );
  if (options.some((m) => m.id === "qwen-1.5b" && m.installed)) {
    assert(
      (await prefs("scout")).usage.some(
        (u) => u.model === "qwen-1.5b" && Number(u.measured) > 0,
      ),
      "automatic comparison selected the larger local model",
    );
  }
  await prefs("main", {
    op: "forgetFact",
    id: fact.id,
    revision: settings.identity_revision,
  });
  assert.deepEqual((await prefs("scout")).facts, []);
  assert.deepEqual((await prefs("scout", { op: "answerInfo", id })).facts, []);
  await prefs("main", {
    op: "remember",
    note: "Expires today",
    days: 1,
    recipients: ["scout"],
    revision: (await prefs()).identity_revision,
  });
  const [old] = (await prefs("scout")).facts;
  const correction = {
    op: "correctFact",
    id: old.id,
    note: "Corrected today",
    revision: (await prefs()).identity_revision,
  };
  await prefs(
    "scout",
    { ...correction, revision: (await prefs("scout")).identity_revision },
    404,
  );
  await prefs("main", correction);
  await prefs("main", correction, 409);
  assert.deepEqual((await prefs("scout")).facts, []);
  const [expiring] = (await prefs()).facts;
  assert.notEqual(expiring.id, old.id);
  assert.equal(expiring.expires, old.expires);
  assert.equal(expiring.note, correction.note);
  assert.ok(path.startsWith(".lab/test-"));
  const client = new pg.Client({
    host: "127.0.0.1",
    port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
    user: "postgres",
    database: "postgres",
    password: readFileSync(path + "password", "utf8"),
  });
  await client.connect();
  try {
    await client.query(
      "UPDATE knowledge SET expires=now()-interval '1 second' WHERE id=$1",
      [expiring.id],
    );
  } finally {
    await client.end();
  }
  assert.deepEqual((await prefs("scout")).facts, []);
  assert.deepEqual((await prefs("scout")).archived, []);
  assert.equal((await prefs()).archived[0].id, expiring.id);
  console.log(
    "Automatic specialist selection, dependent handoff, final summary and knowledge removal passed",
  );
}
