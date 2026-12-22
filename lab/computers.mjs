import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";

// Inspect only synthetic accounts. The product never reads a clipboard.
function guest(script) {
  return execFileSync(
    "ssh",
    [
      "-F",
      fileURLToPath(new URL("../.lab/lima/trial/ssh.config", import.meta.url)),
      "-T",
      "lima-trial",
      script,
    ],
    { encoding: "utf8", timeout: 12000 },
  ).trim();
}
export function selected(bot) {
  const home = "/home/pai-test-" + bot;
  return guest(
    "sudo -n -H -u pai-test-" +
      bot +
      " env DISPLAY=:" +
      (bot === "main" ? 91 : 92) +
      " XAUTHORITY=" +
      home +
      "/.screen-auth sh -c 'xdotool key ctrl+a ctrl+c; sleep .2; timeout 2 xclip -selection clipboard -o'",
  );
}

// Use a fresh loopback origin for each exercise. Cookie scope survives port changes.
async function loginTest(api, bot, grant, domain, signIn, expected) {
  const code = readFileSync("lab/login.py").toString("base64");
  const server = spawn("ssh", [
    "-F",
    fileURLToPath(new URL("../.lab/lima/trial/ssh.config", import.meta.url)),
    "-T",
    "lima-trial",
    `python3 -c "import base64;exec(base64.b64decode('${code}'))"`,
  ]);
  const title = () =>
    guest(
      "sudo -n -u pai-test-" +
        bot +
        " env DISPLAY=:" +
        (bot === "main" ? 91 : 92) +
        " XAUTHORITY=/home/pai-test-" +
        bot +
        "/.screen-auth xdotool getactivewindow getwindowname",
    );
  const key = (k) => api(bot, "input", { ...grant, kind: "key", key: k });
  const type = (text) => api(bot, "input", { ...grant, kind: "text", text });
  const waitTitle = async (name) => {
    for (let i = 0; i < 30; i++) {
      await delay(120);
      if (title().startsWith(name)) return;
    }
    throw Error("The practice account did not reach " + name);
  };
  try {
    const port = (
      await createInterface({ input: server.stdout })
        [Symbol.asyncIterator]()
        .next()
    ).value;
    assert.ok(/^\d+$/.test(port));
    await key("ctrl+t");
    await delay(200);
    await key("ctrl+l");
    await type("http://" + domain + ".localhost:" + port + "/");
    await key("Return");
    if (signIn) {
      await waitTitle("Practice sign in");
      await delay(200);
      await type("2727");
      await key("Return");
    }
    await waitTitle(expected ? "Practice account" : "Practice sign in");
    if (signIn) {
      await key("ctrl+r");
      await delay(400);
      await waitTitle("Practice account");
    }
    await key("ctrl+w");
    await delay(200);
  } finally {
    server.stdin.end();
  }
}

export async function testComputers({ page, request, origin }) {
  assert.equal(
    (await fetch(origin + "/computer", { method: "POST" })).status,
    401,
  );
  const api = async (bot, op, body = {}, expected = 200) => {
    const res = await request("/computer?conversation=" + bot, { op, ...body });
    const result = await res.json();
    assert.equal(
      res.status,
      expected,
      bot + " " + op + " " + res.status + " " + (result.error ?? ""),
    );
    return result;
  };
  const botIds = ["main", "scout"];
  const state = (bot) => api(bot, "state");
  async function ready(bot, shared = false) {
    let s = await api(bot, shared ? "claim" : "state", { shared });
    if (s.mode === "paused") {
      const t = await api(bot, "take", { generation: s.generation, shared });
      s = await api(bot, "resume", {
        generation: t.generation,
        token: t.value,
        shared,
      });
    }
    assert.equal(s.mode, "view");
    return s.generation;
  }
  const generations = await Promise.all(botIds.map((b) => ready(b)));
  const draft = (i, app, text, expected = 200) =>
    api(
      botIds[i],
      "draft",
      { generation: generations[i], app, text },
      expected,
    );
  for (const app of ["mousepad", "chromium"]) {
    const words = botIds.map(
      (id) => id + " " + app + " " + randomUUID().slice(0, 8),
    );
    await Promise.all(words.map((w, i) => draft(i, app, w)));
    await delay(350);
    assert.deepEqual(botIds.map(selected), words);
    console.log("Simultaneous " + app + " input confirmed on both displays");
  }
  for (const [a, b] of [
    ["main", "scout"],
    ["scout", "main"],
  ]) {
    const path = "/home/pai-test-" + b;
    assert.equal(
      guest(
        "sudo -n -u pai-test-" +
          a +
          " sh -c 'test ! -r " +
          path +
          "/browser/Default/Preferences && test ! -r " +
          path +
          "/.screen-auth && ! DISPLAY=:" +
          (b === "main" ? 91 : 92) +
          " xdpyinfo >/dev/null 2>&1 && echo private'",
      ),
      "private",
    );
  }
  const text = "Share " + randomUUID();
  const file = await api("main", "publish", {
    generation: generations[0],
    text,
  });
  assert.equal(
    (
      await api("scout", "read", {
        generation: generations[1],
        name: file.value,
      })
    ).value,
    text,
  );
  await api(
    "scout",
    "read",
    { generation: generations[1], name: "../.screen-auth" },
    422,
  );
  console.log(
    "Sibling browser and display access refused. Explicit shared text passed",
  );
  const inFlight = draft(0, "mousepad", "a".repeat(900));
  await delay(140);
  const queued = draft(0, "mousepad", "stale", 409);
  await delay(40);
  const taking = api("main", "take", { generation: generations[0] });
  const [, , lease] = await Promise.all([inFlight, queued, taking]);
  const control = { generation: lease.generation, token: lease.value };
  await draft(0, "mousepad", "stale", 409);
  await api(
    "main",
    "input",
    { ...control, token: "wrong", kind: "text", text: "invalid" },
    409,
  );
  await api("main", "take", { generation: lease.generation }, 409);
  await draft(1, "mousepad", "Scout still working");
  await delay(200);
  assert.equal(selected("scout"), "Scout still working");
  assert.equal(selected("main"), "a".repeat(900));
  await api("main", "input", { ...control, kind: "text", text: "Manual edit" });
  await delay(250);
  assert.equal(selected("main"), "Manual edit");
  await api("main", "resume", control);
  await api("main", "input", { ...control, kind: "text", text: "stale" }, 409);
  console.log(
    "Drained active typing, invalidated queued work, rejected stale manual input and kept sibling running",
  );
  const before = await state("main");
  const idle = await api("main", "take", { generation: before.generation });
  await delay(12300);
  await api(
    "main",
    "input",
    {
      generation: idle.generation,
      token: idle.value,
      kind: "text",
      text: "lost",
    },
    409,
  );
  assert.equal((await state("main")).mode, "paused");
  await ready("main");
  console.log("Lost viewer lease expired without resuming automation");
  const current = await state("main");
  await api("main", "open", {
    generation: current.generation,
    app: "chromium",
  });
  const button = (n) => page.getByRole("button", { name: n, exact: true });
  const open = () => button("Chief of Staff’s screen").click();
  const screen = page.getByAltText("Live Linux desktop");
  await open();
  await screen.waitFor();
  await button("Take control").click();
  await button("Return control").waitFor();
  await screen.click({ position: { x: 120, y: 125 } });
  await page.keyboard.type("live");
  await delay(400);
  assert.equal((await state("main")).mode, "busy");
  await button("Close").click();
  await delay(300);
  assert.equal((await state("main")).mode, "paused");
  await open();
  await button("Reclaim control").click();
  await button("Return control").click();
  await button("Take control").waitFor();
  await page.getByText("Send text to this computer").click();
  await page.getByLabel("Computer text").fill("Visible note");
  await button("Type in editor").click();
  await page.getByText("Sent to a new editor tab").waitFor();
  await delay(300);
  assert.equal(selected("main"), "Visible note");
  await button("Shared files").click();
  await button(file.value).click();
  await button("Add to message").click();
  assert.ok(
    (await page.locator(".composer textarea").inputValue()).includes(text),
  );
  assert.equal(await page.locator(".turn").count(), 0);
  console.log(
    "React viewer, manual input, close without resume, reclaim and approved typing passed",
  );
  // Exercise an exclusive third login through the same broker.
  let shared;
  try {
    shared = await ready("main", true);
  } catch (e) {
    if (!String(e).includes("423")) throw e;
    const generation = await ready("scout", true);
    await api("scout", "release", { shared: true, generation });
    shared = await ready("main", true);
  }
  await api("scout", "claim", { shared: true }, 423);
  await api("scout", "frame", { shared: true }, 423);
  await api("main", "release", { shared: true, generation: shared });
  const next = await ready("scout", true);
  assert.notEqual(shared, next);
  await api(
    "main",
    "open",
    { shared: true, generation: shared, app: "chromium" },
    423,
  );
  await api("scout", "release", { shared: true, generation: next });
  console.log("Shared login contention, handoff and stale access passed");
  // Set a private local practice login and leave control active during a disconnect.
  const s = await state("main");
  await api("main", "open", { generation: s.generation, app: "chromium" });
  const t = await api("main", "take", { generation: s.generation });
  const pixel = async (bot) => {
    const data = (await api(bot, "frame")).value;
    return page.evaluate(async (jpg) => {
      const img = new Image();
      img.src = "data:image/jpeg;base64," + jpg;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 680;
      const c = canvas.getContext("2d");
      c.drawImage(img, 0, 0);
      return c.getImageData(40, 400, 1, 1).data[2];
    }, data);
  };
  await delay(400);
  if ((await pixel("main")) < 60)
    await api("main", "input", {
      generation: t.generation,
      token: t.value,
      kind: "click",
      x: 195,
      y: 499,
    });
  await delay(500);
  assert.ok((await pixel("main")) > 65);
  const domain = "test-" + randomUUID();
  await loginTest(
    api,
    "main",
    { generation: t.generation, token: t.value },
    domain,
    true,
    true,
  );
  const { writeFileSync } = await import("node:fs");
  writeFileSync(".lab/m3-origin", domain);
  console.log(
    "Live pixels and synthetic manual sign-in through the authenticated viewer passed",
  );
}

export async function verifyReboot({ page, request }) {
  const api = async (bot, op, body = {}) => {
    const response = await request("/computer?conversation=" + bot, {
      op,
      ...body,
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  for (const bot of ["main", "scout"]) {
    const s = await api(bot, "state");
    assert.equal(s.mode, bot === "main" ? "paused" : "view");
    await delay(900);
    const frame = await api(bot, "frame");
    const blue = await page.evaluate(async (jpg) => {
      const img = new Image();
      img.src = "data:image/jpeg;base64," + jpg;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 680;
      const c = canvas.getContext("2d");
      c.drawImage(img, 0, 0);
      return c.getImageData(40, 400, 1, 1).data[2];
    }, frame.value);
    assert.equal(
      blue > 65,
      bot === "main",
      "login after reboot " + bot + " " + blue,
    );
    const t = await api(bot, "take", { generation: s.generation });
    const domain = readFileSync(".lab/m3-origin", "utf8");
    assert.match(domain, /^test-[a-f0-9-]{36}$/);
    const grant = { generation: t.generation, token: t.value };
    await loginTest(api, bot, grant, domain, false, bot === "main");
    await api(bot, "resume", grant);
  }
  console.log(
    "Persisted private Chromium login, sibling separation and fail-closed restart passed",
  );
}
