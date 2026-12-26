import { change, relay } from "../deploy/services.mjs";
import { writeFileSync, unlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
export async function testServices({ path, request, browser, origin }) {
  const dir = path + "leases",
    base = "http://127.0.0.1:4320";
  const proxy = relay(dir, Number(new URL(origin).port));
  await once(proxy, "listening");
  const page = await browser.newPage();
  try {
    assert.equal((await fetch(base)).status, 403);
    change(dir, "companion", 120);
    for (const route of [
      "/events",
      "/tasks",
      "/export",
      "/sandbox",
      "/automation",
      "/computer",
      "/integrations",
      "/desktop",
    ])
      assert.equal((await fetch(base + route)).status, 403);
    const { code } = await (
      await request("/routines", { op: "invite" })
    ).json();
    await page.goto(base);
    await page.getByPlaceholder("Pairing code").fill(code);
    await page.getByRole("button", { name: "Pair", exact: true }).click();
    await page.getByPlaceholder("Message Chief of Staff").waitFor();
    const token = await page.evaluate(() => sessionStorage.paired);
    const read = () =>
      fetch(base + "/companion?conversation=main", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: "{}",
      });
    assert.equal((await read()).status, 200);
    change(dir, "companion", 0);
    assert.equal((await read()).status, 403);
    const address = "box@example.test",
      sender = "user@example.test";
    const { key } = await (
      await request("/automation", {
        op: "configure",
        kind: "mail",
        address,
        sender,
      })
    ).json();
    writeFileSync(path + "forward", key, { mode: 0o600 });
    const forward = async () => {
      const child = spawn("python3", [
        "deploy/forward.py",
        "mail",
        "main",
        path + "forward",
        "--port",
        "4320",
        "--recipient",
        address,
        "--verified-sender",
        sender,
      ]);
      let stdout = "",
        stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.stdin.end(
        "Subject: Parcel\r\nContent-Type: text/plain\r\n\r\nArriving Tuesday.",
      );
      const [status] = await once(child, "close");
      return { status, stdout, stderr };
    };
    assert.equal((await forward()).status, 1);
    change(dir, "mail", 120);
    const sent = await forward();
    assert.equal(sent.status, 0, sent.stderr);
    assert.match(sent.stdout, /202/);
    assert.match((await forward()).stdout, /200/);
    unlinkSync(path + "forward");
    change(dir, "mail", 0);
    const inbox = await (await request("/automation", { op: "list" })).json();
    assert.equal(inbox.pending.length, 1);
    assert.match(inbox.pending[0].body, /Arriving Tuesday/);
    await request("/automation", { op: "dismiss", id: inbox.pending[0].id });
    await request("/automation", { op: "disable", kind: "mail" });
    change(dir, "companion", 1);
    await delay(1100);
    assert.equal((await read()).status, 403);
    console.log(
      "Independent companion and mail leases, expiry, revocation, MIME forwarding and direct access passed",
    );
  } finally {
    await page.close();
    proxy.closeAllConnections();
    proxy.close();
  }
}
