import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
export async function clients({ page, request, click, origin, stop, start }) {
  const manage = (body, bot = "main") =>
    request("/clients?conversation=" + bot, body);
  const issue = async (permissions) => {
    const r = await manage({
      op: "issue",
      label: "Fixture",
      permissions,
      hours: 1,
    });
    assert.equal(r.status, 201);
    return r.json();
  };
  const invoke = (token, body, route = "/api/v1") =>
    fetch(origin + route, {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const rpc = async (token, method, params = {}) =>
    (
      await (
        await invoke(token, { jsonrpc: "2.0", method, id: 1, params }, "/mcp")
      ).json()
    ).result;
  await click("Bot settings");
  await page.locator('[data-page="More settings"]').click();
  await page.getByText("Local apps & scripts", { exact: true }).click();
  await page.getByLabel("App name", { exact: true }).fill("Trial");
  await click("Create access key");
  const key = await page.getByLabel("Client key").inputValue();
  assert.equal(
    (await rpc(key, "initialize", { protocolVersion: "2025-06-18" })).serverInfo
      .name,
    "Posse",
  );
  assert.deepEqual(
    (await rpc(key, "tools/list")).tools.map((t) => t.name),
    ["status"],
  );
  assert.equal(
    (await rpc(key, "tools/call", { name: "status" })).isError,
    false,
  );
  assert.equal(
    (await rpc(key, "tools/call", { name: "pending_notes" })).isError,
    true,
  );
  assert.equal(
    (
      await invoke(key, {
        op: "message",
        args: { id: randomUUID(), text: "stop" },
      })
    ).status,
    403,
  );
  assert.equal((await invoke(key, { op: "status" }, "/bots")).status, 401);
  const issued = await (await manage({ op: "list" })).json();
  assert.equal(issued.items.length, 1);
  assert.ok(!JSON.stringify(issued).includes(key));
  assert.equal(
    (await manage({ op: "revoke", id: issued.items[0].id }, "scout")).status,
    404,
  );
  await click("Revoke Trial");
  await page.getByLabel("Client key").waitFor({ state: "detached" });
  assert.equal((await invoke(key, { op: "status" })).status, 401);
  const grant = await issue(["message", "routines", "notes"]);
  const { token } = grant;
  const other = await issue(["message"]);
  const id = randomUUID(),
    args = { id, text: "Name one color." };
  assert.equal(
    (await invoke(token, { op: "message", args: { id, text: "/save no" } }))
      .status,
    400,
  );
  const duplicate = await Promise.all(
    [1, 2].map(() => invoke(token, { op: "message", args })),
  );
  assert.deepEqual(duplicate.map((r) => r.status).sort(), [200, 202]);
  assert.equal(
    (await invoke(token, { op: "message", args: { id, text: "different" } }))
      .status,
    409,
  );
  assert.equal(
    (await invoke(other.token, { op: "result", args: { id } })).status,
    404,
  );
  let result;
  for (let n = 0; n < 150; n++) {
    result = await (await invoke(token, { op: "result", args: { id } })).json();
    if (result.status === "done") break;
    await delay(400);
  }
  assert.equal(result.status, "done");
  assert.ok(result.answer);
  const note = randomUUID();
  assert.equal(
    (await request("/send", { text: "/save A test note", id: note })).status,
    202,
  );
  assert.equal(
    (await (await invoke(token, { op: "pending_notes" })).json()).items[0].id,
    note,
  );
  const decision = { op: "decide_note", args: { id: note, approve: true } };
  assert.equal((await invoke(token, decision)).status, 200);
  assert.equal((await invoke(token, decision)).status, 409);
  await stop();
  await start();
  assert.equal((await invoke(token, { op: "routines" })).status, 200);
  const roster = await (await request("/bots", { op: "list" })).json(),
    bot = roster.bots[0];
  assert.equal(
    (
      await request("/bots", {
        op: "pause",
        layout: roster.revision,
        generation: bot.generation,
        revision: bot.identity_revision,
      })
    ).status,
    200,
  );
  assert.equal((await invoke(token, { op: "routines" })).status, 401);
  console.log(
    "Scoped MCP and scripts, explicit note review, independent keys, duplicate requests, restart and revocation passed",
  );
}
