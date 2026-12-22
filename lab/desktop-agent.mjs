import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { selected } from "./computers.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
export async function desktopAgent({ page, request, stop, start, web }) {
  const send = async (bot, route, data, status = 200) => {
    const response = await request("/" + route + "?conversation=" + bot, data);
    const result = await response.json();
    assert.equal(
      response.status,
      status,
      bot +
        " " +
        route +
        " " +
        data.op +
        " " +
        response.status +
        " " +
        result.error,
    );
    return result;
  };
  const act = (bot, op, data = {}, status) =>
    send(bot, "computer", { op, ...data }, status);
  const ready = async (bot, shared = false) => {
    let s = await act(bot, shared ? "claim" : "state", { shared });
    if (s.mode === "paused") {
      const t = await act(bot, "take", { generation: s.generation, shared });
      s = await act(bot, "resume", {
        generation: t.generation,
        token: t.value,
        shared,
      });
    }
    return s.generation;
  };
  const task = async (id, status) => {
    for (let n = 0; n < 200; n++) {
      const row = (
        await send("main", "tasks", { op: "list", source: "Computer" })
      ).items.find((t) => t.id === id);
      if (row && !["running", "queued"].includes(row.status)) {
        console.log("Computer task", row.status, row.reply?.slice(0, 80));
        assert.equal(row.status, status);
        return row;
      }
      await delay(350);
    }
    throw Error("Desktop timeout");
  };
  const fields = async (bot, display, text) => ({
    id: randomUUID(),
    text,
    computer: { display, approved: true, shared: false },
    identityRevision: (await send(bot, "preferences", { op: "list" }))
      .identity_revision,
  });
  let [main, scout] = await Promise.all(["main", "scout"].map((b) => ready(b)));
  async function run(text, bot = "main", gen = main, expected = "done") {
    const data = await fields(bot, gen, text);
    await send(bot, "send", data, 202);
    const result = await task(data.id, expected);
    await delay(350);
    return result.reply;
  }
  if (web) {
    assert.match(
      await run("Open https://example.com and tell me the heading"),
      /example domain/i,
    );
    return;
  }
  const code = readFileSync(new URL("./login.py", import.meta.url)).toString(
    "base64",
  );
  const server = spawn("ssh", [
    "-F",
    fileURLToPath(new URL("../.lab/lima/trial/ssh.config", import.meta.url)),
    "-T",
    "lima-trial",
    `python3 -c "import base64;exec(base64.b64decode('${code}'))"`,
  ]);
  try {
    const { value: port } = await createInterface({ input: server.stdout })
      [Symbol.asyncIterator]()
      .next();
    assert.match(port, /^\d+$/);
    const base = "http://" + randomUUID() + ".localhost:" + port;
    assert.match(await run("Open " + base + "/plans"), /Plans/);
    assert.match(
      await run("Click Pricing then copy the title into the editor"),
      /verified the draft/,
    );
    console.log("Browser to native editor transfer verified");

    assert.match(
      await run("Open " + base + '/draft and fill "Subject" with "Orchid"'),
      /Orchid/,
    );
    await run("Click Buy now", "main", main, "error");
    const comparison = await run(
      "Compare " +
        base +
        "/pricing and " +
        base +
        "/blue and tell me the price of each.",
    );
    assert.match(comparison, /19/);
    assert.match(comparison, /35/);
    const support = await run(
      "Open " + base + "/plans and find when customer support is open.",
      "scout",
      scout,
    );
    assert.match(support, /Friday/i);
    const hours = await run(
      "Open " +
        base +
        "/guide and find the museum schedule and opening hours on Sunday.",
      "scout",
      scout,
    );
    assert.match(hours, /10/);
    console.log("Multi-page navigation found a second link on a long page");
    console.log(
      "Verified live tab follow-up, cross-page comparison and autonomous link selection",
    );
    assert.match(await run("Open " + base + "/"), /Practice sign in/);
    const { value: token, generation } = await act("main", "take", {
      generation: main,
    });
    await act("main", "input", {
      generation,
      token,
      kind: "text",
      text: "2727",
    });
    await act("main", "input", {
      generation,
      token,
      kind: "key",
      key: "Return",
    });
    await delay(1200);
    await act("main", "resume", { generation, token });
    await stop();
    await delay(2300);
    await start();
    main = await ready("main");
    scout = await ready("scout");
    assert.match(await run("Open " + base + "/"), /Practice account/);
    assert.match(
      await run("Open " + base + "/", "scout", scout),
      /Practice sign in/,
    );
    console.log(
      "Manual login persisted across restart only on its own desktop",
    );
  } finally {
    server.stdin.end();
  }
  if (process.argv.includes("--browser-only")) return;
  const a = await fields(
    "main",
    main,
    'Open the editor and type "Orchid Paris"',
  );
  const b = await fields(
    "scout",
    scout,
    'Open the editor and type "Juniper Rome"',
  );
  await send(
    "main",
    "send",
    { ...a, computer: { ...a.computer, approved: false } },
    403,
  );
  await send(
    "main",
    "send",
    { ...a, computer: { ...a.computer, display: scout } },
    409,
  );
  await act(
    "main",
    "automate",
    { generation: main, step: "launch", text: "chromium" },
    409,
  );
  await Promise.all([
    send("main", "send", a, 202),
    send("scout", "send", b, 202),
  ]);
  await act("main", "open", { generation: main, app: "chromium" }, 409);
  await Promise.all([task(a.id, "done"), task(b.id, "done")]);
  assert.equal(selected("main"), "Orchid Paris");
  assert.equal(selected("scout"), "Juniper Rome");
  console.log("Verified concurrent native desktop input");
  assert.match(await run("Open calculator and calculate 24+18"), /42/);
  assert.match(await run("Click 7"), /7/);
  assert.match(await run("Open the file manager"), /Thunar|File Manager|Home/i);
  assert.match(await run("Open Chrome"), /Practice account/i);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page
    .locator(".composer textarea")
    .fill('Open the editor and type "' + "A".repeat(1450) + '"');
  await button("Send").click();
  await button("Allow once").click();
  await button("Watch live").click();
  await page.getByAltText("Live Linux desktop").waitFor();
  const running = (await act("main", "state")).task;
  await button("Take control").click();
  await button("Return control").waitFor();
  await task(running.id, "cancelled");
  await send("main", "send", { ...a, id: randomUUID() }, 409);
  await button("Return control").click();
  await delay(700);
  const shared = await ready("scout", true);
  const c = await fields(
    "scout",
    shared,
    "Read the current page and describe it",
  );
  c.computer.shared = true;
  await send("scout", "send", c, 202);
  await act("main", "claim", { shared: true }, 423);
  await act("scout", "release", { shared: true, generation: shared }, 409);
  await send("scout", "cancelled", { id: c.id });
  await task(c.id, "cancelled");
  await act("scout", "release", { shared: true, generation: shared });
  console.log(
    "Manual takeover, stale lease, shared exclusion and cancellation passed",
  );
  const d = await fields(
    "main",
    await ready("main"),
    'Open the editor and type "' + "B".repeat(1450) + '"',
  );
  await send("main", "send", d, 202);
  await delay(800);
  await stop();
  await start();
  await task(d.id, "interrupted");
  await send("main", "send", d, 409);
  console.log("Restart interrupted desktop work without replay");
}
