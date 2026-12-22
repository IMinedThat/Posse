import { grafana } from "./grafana.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
export async function testIntegrations({
  page,
  request,
  path,
  stop,
  start,
  crash,
  publicOnly,
}) {
  const send = async (bot, action, fields = {}, expected = 200) => {
    const response = await request("/integrations?conversation=" + bot, {
      ...fields,
      action,
    });
    const data = await response.json();
    if (response.status !== expected)
      throw Error(
        bot + " " + action + " returned " + response.status + " " + data.error,
      );
    return data;
  };
  const get = async (bot, provider) =>
    (await send(bot, "list")).items.find((i) => i.provider === provider);
  const read = (bot, row, fields = {}, status) =>
    send(
      bot,
      "read",
      { id: row.id, revision: row.revision, ...fields },
      status,
    );
  const bots = ["main", "scout"];
  if (publicOnly) {
    const url = "https://developers.openai.com/mcp";
    const tools = (await send("main", "inspect", { url })).tools;
    const t = tools.find((i) => i.name === "search_openai_docs");
    assert.ok(t);
    const dialog = page.getByRole("dialog");
    const press = (label) =>
      dialog.getByRole("button", { name: label, exact: true }).click();
    await page
      .getByRole("button", { name: "Marketplace", exact: true })
      .click();
    await dialog
      .locator(".connection")
      .filter({ hasText: "Custom HTTPS" })
      .click();
    await dialog.getByLabel("Server URL").fill(url);
    await press("Inspect tools");
    await dialog
      .getByLabel("Tool", { exact: true })
      .selectOption(t.name, { timeout: 30000 })
      .catch(async (e) => {
        console.log((await dialog.innerText()).slice(-400));
        throw e;
      });
    await page.getByLabel("All current and future bots").uncheck();
    await press("Install for Chief of Staff");
    await dialog
      .getByLabel("Tool input (JSON)")
      .fill(JSON.stringify({ query: "Responses API", limit: 1 }));
    await press("Run once");
    await dialog
      .locator(".receipt pre")
      .filter({ hasText: "developers.openai.com" })
      .waitFor({ timeout: 60000 });
    await press("Remove");
    await dialog.getByText("Removed from Chief of Staff.").waitFor();
    await press("Close");
    console.log(
      "Custom HTTPS discovery, tool selection and read passed in Chromium",
    );
    for (const bot of bots) {
      for (const provider of ["docs", "custom"]) {
        const entry = (
          await send(bot, "install", {
            provider,
            url,
            tool: t.name,
            pin: t.fingerprint,
          })
        ).items.find((i) => i.provider === provider);
        const { output } = await read(bot, entry, {
          query: "Responses API",
          args: { query: "Responses API", limit: 1 },
        });
        assert.match(output, /developers\.openai\.com/);
        console.log(bot, provider, "returned live documentation");
        if (provider === "custom") {
          const updated = (
            await send(bot, "update", { ...entry, pin: "0".repeat(64) })
          ).items.find((i) => i.provider === provider);
          assert.match(
            (await read(bot, updated, { args: {} }, 409)).error,
            /definition changed/,
          );
        }
      }
    }
    return;
  }
  const button = (name) => page.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  const click = (name) =>
    modal.getByRole("button", { name, exact: true }).click();
  await button("Marketplace").click();
  await modal.getByPlaceholder("Find integrations").fill("clock");
  await modal.locator(".connection").first().click();
  await click("Cancel");
  assert.equal((await send("main", "list")).items.length, 0);
  await modal.locator(".connection").first().click();
  await page.getByLabel("All current and future bots").uncheck();
  await click("Install for Chief of Staff");
  await click("Read time");
  await modal.locator(".receipt").waitFor();
  await click("Add to message");
  assert.match(
    await page.locator(".composer textarea").inputValue(),
    /\d{4}-\d\d-\d\dT/,
  );
  assert.equal(await page.locator(".turn").count(), 0);
  const clock = await get("main", "clock");
  await read("scout", clock, {}, 403);
  assert.equal(
    (await send("main", "install", { provider: "clock" })).items.length,
    1,
  );
  await send("main", "inspect", { url: "https://127.0.0.1/mcp" }, 409);
  await send(
    "main",
    "inspect",
    { url: "https://example.com/mcp?token=fake" },
    409,
  );
  await send("scout", "install", { provider: "clock" });
  const scout = await get("scout", "clock");
  assert.match((await read("scout", scout)).output, /\d{4}-\d\d-\d\dT/);
  console.log(
    "Catalog, consent cancellation, native stdio, scoped access, duplicate install and URL policy passed",
  );
  const g = await grafana();
  try {
    await button("Marketplace").click();
    await modal.getByPlaceholder("Find integrations").fill("grafana");
    await modal.locator(".connection").first().click();
    await modal.getByLabel("Server URL").fill(g.url);
    await page.getByLabel("All current and future bots").uncheck();
    await click("Install for Chief of Staff");
    await modal.getByLabel("Service account token").fill((await g.issue()).key);
    await modal.getByLabel("Search query").fill("ferry");
    await click("Search dashboards");
    await modal.getByText("Local ferry readings", { exact: true }).waitFor();
    assert.equal(
      await modal.getByLabel("Service account token").inputValue(),
      "",
    );
    await click("Review update");
    await click("Update for Chief of Staff");
    await modal.getByText("Sign in", { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth));
    await click("Disable");
    await modal.getByText("Disabled", { exact: true }).waitFor();
    await click("Enable for Chief of Staff");
    await modal.getByText("Sign in", { exact: true }).waitFor();
    await click("Close");
    console.log(
      "Grafana UI authentication, read, update, disable and re-enable passed",
    );
    for (const bot of bots) {
      await send(bot, "install", { provider: "grafana", url: g.url });
      const row = await get(bot, "grafana");
      assert.equal(row.status, "Sign in");
      const grant = await g.issue();
      const result = await read(bot, row, { token: grant.key, query: "ferry" });
      assert.match(result.output, /Local ferry readings/);
      const verified = await get(bot, "grafana");
      assert.equal(verified.status, "Verified");
      assert.ok(!JSON.stringify(verified).includes(grant.key));
      for (const f of readdirSync(path).filter((n) =>
        n.startsWith("integration-"),
      ))
        assert.ok(!readFileSync(path + f, "utf8").includes(grant.key));
      const sibling = bot === "main" ? "scout" : "main";
      await read(sibling, row, {}, 403);
      await grant.revoke();
      assert.match((await read(bot, row, {}, 409)).error, /rejected/);
      const replacement = await g.issue();
      await read(bot, row, { token: replacement.key });
      const file =
        path +
        "integration-" +
        row.id +
        "-" +
        row.revision +
        (bot === "main" ? ".toml" : ".yaml");
      writeFileSync(file, "drift");
      assert.equal((await get(bot, "grafana")).status, "Repair needed");
      await read(bot, row, {}, 409);
      await send(bot, "repair", row);
      assert.ok(!existsSync(file));
      const fresh = await get(bot, "grafana");
      await read(bot, row, {}, 409);
      await read(bot, fresh, { token: replacement.key });
      console.log(
        bot,
        "Grafana Viewer search, provider revocation, redaction, drift and repair passed",
      );
    }
    await stop();
    await start();
    await page.reload();
    for (const bot of bots) {
      const row = await get(bot, "grafana");
      assert.equal(row.status, "Sign in");
      await read(bot, row, {}, 409);
      const expired = await g.issue(1);
      await delay(1900);
      await read(bot, row, { token: expired.key }, 409);
      await send(bot, "remove", row);
    }
    console.log("Restart forgot tokens and expired credentials failed closed");
    let incoming;
    const gate = createServer(async (req, res) => {
      if (!req.url.startsWith("/api/search"))
        return void res.writeHead(404).end();
      incoming();
      res.on("error", () => {});
    });
    gate.listen(0, "127.0.0.1");
    await once(gate, "listening");
    const closedPort = gate.address().port;
    try {
      for (const bot of bots) {
        const url = "http://127.0.0.1:" + gate.address().port;
        await send(bot, "install", { provider: "grafana", url });
        const row = await get(bot, "grafana");
        const started = new Promise((resolve) => (incoming = resolve));
        const pending = read(bot, row, { token: (await g.issue()).key }, 403);
        await Promise.race([
          started,
          delay(18000, undefined, { ref: false }).then(() => {
            throw Error("Read did not reach provider");
          }),
        ]);
        await send(bot, "disable", row);
        await pending;
        await read(bot, row, {}, 403);
        const off = await get(bot, "grafana");
        assert.equal(off.status, "Disabled");
        await send(bot, "remove", off);
        console.log(bot, "in-flight revocation blocked further access");
      }
    } finally {
      gate.closeAllConnections();
      gate.close();
    }
    for (const bot of bots) {
      const url = "http://127.0.0.1:" + closedPort;
      await send(bot, "install", { provider: "grafana", url });
      const row = await get(bot, "grafana");
      const error = await read(bot, row, { token: "invalid-test-token" }, 409);
      assert.match(error.error, /address|availability/);
      await send(bot, "remove", row);
    }
    console.log(
      "Provider outage returned a recovery instruction on both engines",
    );
    const interrupted =
      path + "integration-" + clock.id + "-" + clock.revision + ".toml.tmp";
    writeFileSync(interrupted, "unfinished");
    await crash();
    await start();
    assert.ok(!existsSync(interrupted));
    await read("main", clock);
    assert.equal((await request("/engine", { engine: "hermes" })).status, 200);
    assert.equal((await get("main", "clock")).status, "Disabled");
    await read("main", clock, {}, 403);
    await read("scout", scout);
    console.log(
      "Interrupted staging cleanup and profile switch invalidation passed",
    );
  } finally {
    await g.close();
  }
}
