import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
const name = "m1-" + randomUUID();
const docker = process.env.DOCKER_COMMAND || "docker";
const compose = (...args) =>
  execFileSync(docker, ["compose", "-p", name, "--profile", "linux", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
const base = "http://127.0.0.1:4319";
async function ready() {
  for (let n = 0; n < 100; n++) {
    if (
      await fetch(base, { signal: AbortSignal.timeout(1000) }).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await delay(250);
  }
  throw Error("Controller did not start");
}
const browser = await chromium.launch();
try {
  compose("up", "--no-build", "-d", "--wait");
  await ready();
  const owner = compose(
    "exec",
    "-T",
    "controller",
    "cat",
    ".lab/server/owner",
  ).trim();
  assert.ok(/^[a-f0-9]{64}$/.test(owner));
  const open = async () => {
    const p = await browser.newPage();
    p.setDefaultTimeout(75000);
    await p.goto(base + "/#" + owner);
    await p.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
    return p;
  };
  let p = await open();
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).last().click();
  const send = async (text) => {
    await p.getByLabel("Message Chief of Staff").fill(text);
    await click("Send");
  };
  const read = async () =>
    await (
      await fetch(base + "/export", {
        headers: { authorization: "Bearer " + owner },
      })
    ).json();
  await send("Write a story about a sailing trip in twenty paragraphs.");
  await p.locator(".reply").first().waitFor();
  assert.equal(
    await p.getByRole("button", { name: "Stop", exact: true }).count(),
    1,
  );
  await p.close();
  p = await open();
  await p.locator(".reply").first().waitFor();
  await p
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "hidden" });
  const history = (await read()).events;
  assert.equal(history.at(-1).kind, "done");
  assert.equal(history.filter((e) => e.kind === "user").length, 1);
  // Rich text no longer has the same textContent as its Markdown source.
  // Capture the raw reply through Copy without changing the host clipboard.
  await p.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.copiedReply = value;
        },
      },
    });
  });
  await p.locator(".reply").first().hover();
  await click("Copy reply");
  assert.equal(
    await p.evaluate(() => window.copiedReply),
    history
      .filter((e) => e.kind === "text")
      .map((e) => e.value)
      .join(""),
  );
  console.log("Closed browser mid-generation. Exact stream replay verified.");
  await send("/save stale request");
  await p.getByRole("button", { name: "Allow once" }).waitFor();
  const approval = (await read()).events.at(-1);
  compose("restart", "controller");
  await ready();
  await p
    .getByText("Interrupted by restart. Review before resending.")
    .waitFor();
  assert.equal(
    (
      await fetch(base + "/saved", {
        method: "POST",
        headers: { authorization: "Bearer " + owner },
        body: JSON.stringify({ id: approval.run }),
      })
    ).status,
    409,
  );
  await send("Reply with just the word hello.");
  await p.locator(".reply").nth(1).waitFor();
  await p
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "hidden" });
  await click("Bot settings");
  const download = p.waitForEvent("download");
  await p.locator('[data-page="More settings"]').click();
  await click("Export conversation");
  const exported = JSON.parse(
    readFileSync(await (await download).path(), "utf8"),
  );
  assert.deepEqual(exported, await read());
  assert.equal(exported.events.at(-1).kind, "done");
  assert.ok(!JSON.stringify(exported).includes(owner));
  await click("Clear conversation");
  await click("Delete permanently");
  await p.locator(".welcome .greeting").waitFor();
  assert.deepEqual((await read()).events, []);
  compose("exec", "-T", "controller", "test", "!", "-e", ".lab/server/engine");
  console.log(
    "Stale approval refused, native resume, JSON export, deletion and cleanup passed.",
  );
  // A new install has only the main bot.
  assert.equal(
    (
      await fetch(base + "/bots", {
        method: "POST",
        headers: { authorization: "Bearer " + owner },
        body: JSON.stringify({
          op: "create",
          name: "AI Scout",
          avatar: 6,
          category: "My bots",
        }),
      })
    ).status,
    201,
  );
  await p
    .locator(".roster")
    .getByRole("button", { name: /AI Scout/ })
    .click();
  const scout = p.getByLabel("Message AI Scout");
  await scout.fill("Answer in one word. What is the capital of Italy?");
  await click("Send");
  await p.locator(".reply").waitFor();
  await p
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "hidden" });
  await click("Library");
  await p.getByRole("switch", { name: "Save replies as files" }).click();
  await p
    .locator('[aria-label="Save replies as files"][aria-checked=true]')
    .waitFor();
  await scout.fill("/file Compose test");
  await click("Send");
  await click("Allow once");
  await p.getByText(/\.txt saved to Library/).waitFor();
  assert.deepEqual((await read()).events, []);
  console.log("Linux CPU second bot inference and approved MCP file passed.");
} finally {
  await browser.close();
  compose("down", "--volumes");
}
