import { createServer } from "node:https";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
export async function fixture() {
  const dir = mkdtempSync(tmpdir() + "/mcp-"),
    token = randomUUID();
  const cert = dir + "/cert.pem",
    key = dir + "/key.pem";
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=fixture.example.test",
      "-addext",
      "subjectAltName=DNS:fixture.example.test,DNS:mcp.composio.dev,DNS:mcp.notion.com,DNS:mcp.kiwi.com",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  let dispatches = 0;
  // Stands in for two library services. Neither real one is contacted.
  const library = { live: "", signedOut: 0, asked: [], version: 1 };
  async function stand(req, res) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const answer = (body, status = 200) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(body));
    const notion = req.headers.host === "mcp.notion.com",
      home = "https://mcp.notion.com";
    if (notion && req.url === "/.well-known/oauth-protected-resource/mcp")
      return answer({ resource: home + "/mcp", authorization_servers: [home] });
    if (notion && req.url === "/.well-known/oauth-authorization-server")
      return answer({
        issuer: home,
        authorization_endpoint: home + "/authorize",
        token_endpoint: home + "/token",
        registration_endpoint: home + "/register",
        revocation_endpoint: home + "/revoke",
        code_challenge_methods_supported: ["S256"],
      });
    if (notion && req.url === "/register")
      return answer({ client_id: "test-client" }, 201);
    if (notion && req.url === "/revoke") {
      library.signedOut++;
      return answer({});
    }
    if (notion && req.url === "/token") {
      // Every pass is already old, so each use renews it.
      library.live = "person:grant:" + randomUUID();
      return answer({
        token_type: "bearer",
        access_token: library.live,
        refresh_token: "renew-" + randomUUID(),
        expires_in: 1,
      });
    }
    if (notion && req.headers.authorization !== "Bearer " + library.live)
      return answer({}, 401);
    const { id, method, params } = JSON.parse(raw);
    if (!id) return res.writeHead(202).end();
    const read = { readOnlyHint: true };
    const words = { type: "string", description: "What to look for." };
    const tools = notion
      ? [
          {
            name: "notion-fetch",
            description: "Read one page. Needs its address.",
            inputSchema: {
              type: "object",
              properties: { id: words },
              required: ["id"],
            },
            annotations: read,
          },
          {
            name: "notion-search",
            description: "Search pages. Version " + library.version,
            inputSchema: {
              type: "object",
              properties: {
                query: words,
                page_size: { type: "integer" },
                ...(library.version > 1 && { sort: { enum: ["new", "old"] } }),
              },
              required: ["query"],
            },
            annotations: read,
          },
          {
            name: "notion-create-pages",
            inputSchema: { type: "object" },
            annotations: { readOnlyHint: false },
          },
        ]
      : [
          {
            name: "search-flight",
            description: "Search flights",
            inputSchema: { type: "object", properties: { flyFrom: words } },
            annotations: read,
          },
        ];
    if (method === "tools/call") library.asked.push(params);
    const leg = {
      route: ["LIS", "FCO"],
      departureTime: "2027-02-05T10:00:00",
      arrivalTime: "2027-02-05T14:05:00",
      stops: 0,
      segments: [{ carrierName: "Sample Air" }],
    };
    const text = notion
      ? "Launch plan: May 4"
      : JSON.stringify({
          query: "Lisbon to Rome",
          itineraries: [
            { priceFormatted: "46 USD", outbound: leg, bookingUrl: "kiwi" },
          ],
        });
    answer({
      jsonrpc: "2.0",
      id,
      result:
        method === "initialize"
          ? {
              protocolVersion: params.protocolVersion,
              serverInfo: { name: "Test", version: "1" },
              capabilities: { tools: {} },
            }
          : method === "tools/list"
            ? { tools }
            : { content: [{ type: "text", text }] },
    });
  }
  const server = createServer(
    { cert: readFileSync(cert), key: readFileSync(key) },
    async (req, res) => {
      if (["mcp.notion.com", "mcp.kiwi.com"].includes(req.headers.host))
        return stand(req, res);
      if (
        req.headers.host === "mcp.composio.dev"
          ? req.headers["x-api-key"] !== token ||
            req.headers.authorization !== undefined
          : req.headers.authorization !== "Bearer " + token ||
            req.headers["x-api-key"] !== undefined
      )
        return res.writeHead(401).end();
      if (req.url === "/redirect")
        return res
          .writeHead(302, { Location: "https://fixture.example.test/other" })
          .end();
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const { id, method, params } = JSON.parse(raw);
      if (!id) return res.writeHead(202).end();
      // Leave the read in doubt until the controller is interrupted.
      if (method === "tools/call" && params.arguments?.code === 6317) {
        dispatches++;
        return;
      }
      const result =
        method === "initialize"
          ? {
              protocolVersion: params.protocolVersion,
              serverInfo: { name: "Test", version: "1" },
              capabilities: { tools: {} },
            }
          : method === "tools/list"
            ? {
                tools: [
                  {
                    name: "lookup",
                    description: "Read a fixture",
                    inputSchema: { type: "object" },
                    annotations: { readOnlyHint: true },
                  },
                  {
                    name: "write",
                    inputSchema: { type: "object" },
                    annotations: { destructiveHint: true },
                  },
                ],
              }
            : {
                content: [
                  {
                    type: "text",
                    text: params.arguments.echo
                      ? token
                      : "Approved " + params.arguments.code,
                  },
                ],
              };
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    token,
    library,
    dispatches: () => dispatches,
    env: { MCP_TEST_PORT: String(server.address().port), MCP_TEST_CA: cert },
    close() {
      server.close();
      server.closeAllConnections();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export async function manager({
  page,
  request,
  start,
  crash,
  fixture,
  token,
  live,
}) {
  const send = async (bot, action, fields = {}, expected = 200) => {
    const response = await request("/integrations?conversation=" + bot, {
      ...fields,
      action,
    });
    const data = await response.json();
    assert.equal(
      response.status,
      expected,
      bot + " " + action + " " + (data.error ?? response.status),
    );
    assert.ok(!JSON.stringify(data).includes(token));
    return data;
  };
  const ids = ["main", "scout"];
  for (const engine of ["claude", "gemini", "opencode"]) {
    const r = await request("/bots", {
      op: "create",
      name: "Tester " + engine,
      engine,
      avatar: 1,
      category: "Tools",
    });
    assert.equal(r.status, 201);
    ids.push((await r.json()).id);
  }
  const get = async (bot, provider) =>
    (await send(bot, "list")).items.find((i) => i.provider === provider);
  if (live) {
    for (const bot of ids) {
      const row = (await send(bot, "install", { provider: "learn" })).items[0];
      const r = await send(bot, "read", { ...row, query: "Azure Functions" });
      assert.match(r.output, /learn.microsoft.com/);
      console.log(row.engine, "live Microsoft Learn search passed");
    }
    return;
  }
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  const dialog = page.getByRole("dialog"),
    click = (name) => dialog.getByRole("button", { name, exact: true }).click();
  await dialog.getByPlaceholder("Find integrations").fill("clock");
  await dialog.locator(".connection").first().click();
  await page.getByLabel("All current and future bots").uncheck();
  await page.getByLabel("Set up with").selectOption("scout");
  assert.equal(
    await page.getByLabel("All current and future bots").isChecked(),
    false,
  );
  await page.getByLabel("Set up with").selectOption("main");
  await click("Install for Chief of Staff");
  await dialog.getByText("Manage bot access").click();
  await click("Allow for AI Scout");
  await dialog.getByRole("button", { name: "Disable for AI Scout" }).waitFor();
  const old = await get("scout", "clock");
  await click("Disable for AI Scout");
  await dialog.getByRole("button", { name: "Allow for AI Scout" }).waitFor();
  await send("scout", "read", old, 403);
  await send("scout", "enable", old, 409);
  await click("Allow for AI Scout");
  await dialog.getByRole("button", { name: "Disable for AI Scout" }).waitFor();
  console.log("Cross-bot install, revoke and stale access passed");
  const managedUrl = "https://mcp.composio.dev/fixture";
  const managed = await send("main", "inspect", { url: managedUrl, token });
  assert.deepEqual(
    managed.tools.map((t) => t.name),
    ["lookup"],
  );
  console.log(
    "Composio-specific header and read-only discovery passed against local TLS fixture",
  );
  const url = "https://fixture.example.test/mcp";
  await send("main", "inspect", { url }, 409);
  await send(
    "main",
    "inspect",
    { url: "https://fixture.example.test/redirect", token },
    409,
  );
  const { tools } = await send("main", "inspect", { url, token });
  assert.deepEqual(
    tools.map((t) => t.name),
    ["lookup"],
  );
  for (const bot of ids) {
    const { capabilities } = await send(bot, "list");
    if (!ids.slice(0, 2).includes(bot)) {
      assert.equal(capabilities.grafana, null);
      await send(
        bot,
        "install",
        { provider: "grafana", url: "https://demo.grafana.net" },
        409,
      );
      await send(bot, "install", { provider: "clock" });
    }
    const clock = await get(bot, "clock");
    assert.match((await send(bot, "read", clock)).output, /^\d{4}-/);
    if (!ids.slice(0, 2).includes(bot)) {
      const identityRevision = (
        await (
          await request("/preferences?conversation=" + bot, { op: "list" })
        ).json()
      ).identity_revision;
      const id = randomUUID();
      const turn = await request("/tool-turn?conversation=" + bot, {
        id,
        identityRevision,
        approved: true,
        integration: clock.id,
        revision: clock.revision,
        text: "What year does this clock show? Answer with the year only.",
      });
      assert.equal(turn.status, 202);
      let task;
      for (let i = 0; i < 180; i++) {
        task = (
          await (
            await request("/tasks", { op: "list", source: "Tool", bot })
          ).json()
        ).items.find((t) => t.id === id);
        if (task && !["running", "queued"].includes(task.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      assert.equal(task?.status, "done");
      assert.match(task.reply, new RegExp(String(new Date().getUTCFullYear())));
    }
    const fields = {
      provider: "custom",
      url,
      tool: "lookup",
      pin: tools[0].fingerprint,
    };
    await send(bot, "install", fields);
    const item = await get(bot, "custom");
    await send(bot, "read", { ...item, args: {} }, 409);
    assert.equal(
      (await send(bot, "read", { ...item, token, args: { code: 7 } })).output,
      "Approved 7",
    );
    assert.ok((await get(bot, "custom")).authenticated);
    if (bot === "main") {
      const second = (
        await send(bot, "install", { ...fields, account_alias: "Studio" })
      ).items.find((i) => i.account_alias === "Studio");
      assert.ok(second && second.id !== item.id && !second.authenticated);
      await send(bot, "read", { ...second, args: { code: 7 } }, 409);
      assert.equal(
        (await send(bot, "read", { ...second, token, args: { code: 7 } }))
          .output,
        "Approved 7",
      );
      const identityRevision = (
        await (
          await request("/preferences?conversation=main", { op: "list" })
        ).json()
      ).identity_revision;
      const custom = {
        identityRevision,
        approved: true,
        integration: second.id,
        revision: second.revision,
        text: "Which code was approved? Return the number.",
      };
      const review = async (body) =>
        (await (await request("/tool-review?conversation=main", body)).json())
          .review;
      const { id } = await review({
        op: "start",
        identityRevision,
        source: "Use a tool",
      });
      const chosen = await review({
        op: "choose",
        id,
        previous: null,
        revision: second.revision,
      });
      assert.equal(chosen.target, second.id);
      assert.ok(chosen.login);
      assert.ok(!JSON.stringify(chosen).includes(token));
      await send(bot, "read", { ...second, token, args: { code: 7 } });
      assert.equal(
        (
          await request("/tool-turn?conversation=main", {
            ...custom,
            id,
            review: id,
            query: '{"code":17}',
          })
        ).status,
        409,
      );
      await review({ op: "cancel", id, previous: second.revision });
      assert.equal(await review({ op: "pending" }), undefined);
      console.log("New login invalidated an outstanding account review");
      for (const query of ["[]", '{"token":"never"}', "malformed"])
        assert.equal(
          (
            await request("/tool-turn?conversation=main", {
              ...custom,
              id: randomUUID(),
              query,
            })
          ).status,
          409,
        );
      const turnId = randomUUID();
      const turn = { ...custom, id: turnId, query: '{"code":17}' };
      assert.equal(
        (await request("/tool-turn?conversation=main", turn)).status,
        202,
      );
      assert.equal(
        (await request("/tool-turn?conversation=main", turn)).status,
        409,
      );
      let outcome;
      for (let n = 0; n < 150; n++) {
        outcome = (
          await (
            await request("/tasks", { op: "list", source: "Tool", bot })
          ).json()
        ).items.find((t) => t.id === turnId);
        if (outcome && !["queued", "running"].includes(outcome.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      assert.equal(outcome?.status, "done");
      assert.equal((await send(bot, "previous")).revision, second.revision);
      assert.notEqual(
        (await send("scout", "previous")).revision,
        second.revision,
      );
      console.log(
        "Named custom account, invalid arguments and duplicate call rejection passed",
      );
      await send(bot, "remove", second);
      assert.ok((await get(bot, "custom")).authenticated);
      continue;
    }
    await send(bot, "disable", item);
    const off = await get(bot, "custom");
    assert.ok(!off.authenticated);
    await send(bot, "remove", off);
    console.log(
      clock.engine,
      clock.route,
      item.route,
      "clock, bearer and revocation passed",
    );
  }
  await click("All integrations");
  await dialog.getByPlaceholder("Find integrations").fill("lookup");
  await dialog.locator(".connection").filter({ hasText: "lookup" }).click();
  await dialog.getByPlaceholder("{}").fill('{"code":9}');
  const password = dialog.locator('input[type="password"]');
  await password.fill(token);
  await click("Run once");
  await dialog
    .locator(".receipt")
    .getByText("Approved 9")
    .waitFor({ timeout: 60000 });
  assert.equal(await password.inputValue(), "");
  assert.ok(!(await dialog.innerText()).includes(token));
  console.log("Bearer input cleanup and custom read receipt passed");
  const oldItem = await get("main", "custom");
  assert.equal(
    (await send("main", "read", { ...oldItem, args: { code: 8 } })).output,
    "Approved 8",
  );
  const revision = (
    await (
      await request("/preferences?conversation=main", { op: "list" })
    ).json()
  ).identity_revision;
  const uncertain = {
    id: randomUUID(),
    identityRevision: revision,
    approved: true,
    integration: oldItem.id,
    revision: oldItem.revision,
    text: "Read the fixture",
    query: '{"code":6317}',
  };
  assert.equal(
    (await request("/tool-turn?conversation=main", uncertain)).status,
    202,
  );
  for (let n = 0; !fixture.dispatches() && n < 150; n++)
    await new Promise((r) => setTimeout(r, 200));
  assert.equal(fixture.dispatches(), 1);
  await crash();
  await start();
  assert.equal(
    (await request("/tool-turn?conversation=main", uncertain)).status,
    409,
  );
  const history = await (
    await request("/tasks", { op: "list", source: "Tool", bot: "main" })
  ).json();
  assert.equal(
    history.items.find((t) => t.id === uncertain.id)?.status,
    "interrupted",
  );
  assert.equal(fixture.dispatches(), 1);
  console.log(
    "Interrupted after dispatch, refused duplicate and retained one tool call",
  );
  assert.ok(!(await get("main", "custom")).authenticated);
  await send("main", "read", { ...oldItem, args: {} }, 409);
  await send("main", "read", { ...oldItem, token, args: { echo: true } }, 409);
  console.log("Restart sign-out and credential echo refusal passed");
}
