// A new Posse with its real controller and database, from the first window to
// the first reply. onboarding.mjs covers signing in with made-up answers. This
// one shows that what's behind the window agrees: nothing gets lost when Posse
// closes halfway, and nobody ends up with two bots.
//   npm run build && node --import tsx lab/clean-install.mjs
// It uses free ports, a throwaway workspace and a stand-in for ChatGPT. No
// account is touched and no window shows.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { chromium } from "playwright";
import { firstRequest } from "../ui/welcome-steps.ts";
import { fixture } from "./plans.mjs";

if (!existsSync("dist/index.html")) throw Error("Run npm run build first");
async function free() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}
const run = randomUUID(),
  path = `.lab/test-${run}/`;
const web = await free(),
  data = await free(),
  origin = "http://127.0.0.1:" + web;
let server;
async function start(more = {}) {
  server = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "./lab/perf-ports.mjs",
      "controller/main.ts",
    ],
    {
      env: {
        ...process.env,
        TEST_WORKSPACE: "1",
        TEST_FIRST_RUN: "1",
        TEST_NO_LOCAL: "1",
        TEST_RUN: run,
        NATIVE_SMOKE: "0",
        PERF_WEB: String(web),
        PERF_DATA: String(data),
        ...more,
      },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    },
  );
  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
    server.once("exit", () => fail(Error("The controller stopped")));
  });
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
const request = (route, body) =>
  fetch(origin + route, {
    method: "POST",
    headers: {
      authorization: "Bearer " + readFileSync(path + "owner", "utf8"),
    },
    body: JSON.stringify({ generation: 0, ...body }),
  });
const list = async () => (await request("/bots", { op: "list" })).json();
const until = async (check, what) => {
  for (let i = 0; i < 120; i++) {
    if (await check()) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.fail(what);
};

const service = await fixture();
const { plan } = service;
// Only the newest message. The hello stays part of what came before.
const said = (body) =>
  JSON.stringify(body.input.findLast((x) => x.role === "user").content);
plan.answer = (body) => [
  {
    text: said(body).includes("Say hello")
      ? "Hi, Juniper here. What are we doing today?"
      : "What’s already fixed today?",
  },
];
const browser = await chromium.launch();
try {
  await start();
  const page = await browser.newPage({
    viewport: { width: 1220, height: 860 },
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin + "/#" + readFileSync(path + "owner", "utf8"));
  const setup = page.getByRole("region", { name: "Set up Posse" });
  const button = (name) => setup.getByRole("button", { name, exact: true });
  const heading = (name) =>
    setup.getByRole("heading", { name, exact: true }).waitFor();

  // Nothing is connected. Test workspaces can't open a sign-in page.
  await heading("Where should Posse run?");
  await button("This Mac Recommended").click();
  await heading("Choose your AI");
  await button("Gemini").waitFor();
  const fresh = await list();
  assert.equal(fresh.welcome, true);
  assert.deepEqual(
    fresh.bots.map((b) => [b.name, b.auth]),
    [["Chief of Staff", "none"]],
  );
  for (const [body, status] of [
    [{ op: "signin" }, 400],
    [{ op: "cancelSignin" }, 200],
    [{ op: "cancelSignin", provider: "claude" }, 200],
  ])
    assert.equal((await request("/preferences", body)).status, status);
  console.log("A clean install opens on one page with one bot behind it");

  // ChatGPT is connected, but its models can't be read yet.
  plan.down = true;
  await stop();
  await start(service.env);
  await page.reload();
  await heading("ChatGPT is connected");
  await setup.locator(".setup-note:not(:empty)").waitFor();
  assert.equal((await list()).bots[0].auth, "none");
  plan.down = false;
  const name = setup.getByLabel("Name"),
    wish = setup.getByLabel("What should it help with first?");
  await name.waitFor();
  assert.equal((await list()).bots[0].auth, "chatgpt");
  assert.equal(await wish.inputValue(), firstRequest);
  console.log("It went on by itself once the models could be read");

  // Posse closes halfway.
  await name.fill("Juniper");
  await stop();
  await start(service.env);
  await page.reload();
  await name.waitFor();
  assert.equal(await name.inputValue(), "Juniper");
  assert.equal((await list()).bots.length, 1);
  assert.equal((await list()).welcome, true);
  assert.equal(plan.asked.length, 0, "nothing was sent to the model so far");
  await button("Start chatting").click();
  await setup.waitFor({ state: "detached" });
  const replies = page.locator(".turn .reply");
  await replies.getByText("Hi, Juniper here.", { exact: false }).waitFor();
  assert.equal(plan.asked.length, 1, "only its own hello");
  const box = page.getByLabel("Message Juniper");
  assert.equal(await box.inputValue(), firstRequest);
  assert.equal(await page.locator(".turn .mine").count(), 0);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await replies.getByText("What’s already fixed today?").waitFor();
  assert.equal(
    plan.asked.filter((body) => said(body).includes(firstRequest)).length,
    1,
  );
  assert.equal(await box.inputValue(), "");
  console.log("The name stayed, the bot said hello and answered one message");

  // The answer to a new bot got lost, and it is asked for again.
  const make = (key, name = "Scout") =>
    request("/bots", {
      op: "create",
      key,
      name,
      avatar: 7,
      category: "My bots",
    });
  const key = randomUUID();
  const both = await Promise.all([make(key), make(key)]);
  assert.deepEqual(
    both.map((r) => r.status),
    [201, 201],
  );
  const again = await make(key);
  assert.equal(again.status, 201);
  assert.equal((await again.json()).id, key);
  await until(async () => (await list()).bots.length === 2, "not two bots");
  assert.equal((await make("not a key", "Writer")).status, 201);
  assert.equal((await list()).bots.length, 3);
  console.log("Asking twice for the same new bot makes one");

  // An existing workspace never sees any of this again.
  await stop();
  await start(service.env);
  await page.reload();
  await replies.getByText("What’s already fixed today?").waitFor();
  assert.equal(await setup.count(), 0);
  const kept = await list();
  assert.equal(kept.welcome, false);
  assert.deepEqual(kept.bots.map((b) => b.name).sort(), [
    "Juniper",
    "Scout",
    "Writer",
  ]);
  assert.deepEqual(errors, []);
  console.log("After a restart everything is there and setup stays away");
  // Exercise the real credential scopes and migration without opening a
  // provider connection. No discovery, sign-in or consent to generate.
  const testBot = kept.bots.find((b) => b.name === "Writer").id;
  const switchTo = async (connection, remote) => {
    const { generation } = (await list()).bots.find((b) => b.id === testBot);
    return (
      await request("/connection?conversation=" + testBot, {
        generation,
        connection,
        remote,
      })
    ).status;
  };
  for (const [provider, prefix, model] of [
    ["grok", "xai-", "grok-example"],
    ["openrouter", "sk-or-v1-", "example/model:free"],
    ["zen", "sk-", "example"],
    ["ollama", "", "example:7b"],
    ["compatible", "", "vendor/example"],
  ]) {
    if (prefix) {
      assert.equal(await switchTo(provider, model), 403);
      assert.equal(
        (
          await request("/preferences?conversation=" + testBot, {
            op: "store",
            provider,
            value: prefix + "a".repeat(36),
            passphrase: "synthetic test secret",
            everyone: true,
          })
        ).status,
        200,
      );
    }
    assert.equal(await switchTo(provider, model), 200);
    const chosen = (await list()).bots.find((b) => b.id === testBot);
    assert.deepEqual([chosen.auth, chosen.remote_model], [provider, model]);
    assert.equal(
      (await request("/bots?conversation=" + testBot, { op: "hello" })).status,
      403,
    );
  }
  assert.equal(await switchTo("compatible", "https://example.invalid"), 400);
  console.log(
    "Five provider routes retained their models and refused automatic greetings",
  );
} finally {
  await browser.close();
  await stop();
  service.close();
  rmSync(path, { recursive: true, force: true });
}
