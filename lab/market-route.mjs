// Portless. Use synthetic storage and account responses and use an empty disposable workspace.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
process.env.TEST_WORKSPACE = "1";
process.env.TEST_RUN = randomUUID();
process.env.PERSONAL_AI_DATA = resolve(".lab");
const dir = resolve(".lab/test-" + process.env.TEST_RUN);
const mocks = registerHooks({
  load(url, ctx, next) {
    if (new URL(url).pathname.endsWith("/controller/database.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const pool={query:globalThis.marketQuery}, transaction=fn=>fn(pool),boss={},stop=()=>{}",
      };
    if (url.endsWith("/controller/signin.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source: `
export const accounts=()=>[], signedIn=()=>globalThis.login, accountToken=async()=>"fixture-only", beginSignIn=null, expireAccount=null, loadAccounts=null, signOut=null;`,
      };
    if (url.endsWith("/controller/remote.ts")) {
      return {
        shortCircuit: true,
        format: "module",
        source: `
export * from "./remote.ts?original";
import {googleRead} from "./google-read.ts";
import {listed} from "./official.ts";
export async function inspect(raw){return googleRead(listed(raw),async()=>{throw Error("unexpected request")})}`,
      };
    }
    return next(url, ctx);
  },
});
const calls = [],
  rows = [];
globalThis.login = "fixture";
globalThis.marketQuery = async (sql, params) => {
  calls.push(params);
  if (sql.includes("pg_advisory")) return {};
  if (sql.includes("SELECT conversations.id"))
    return { rows: [{ id: "one", generation: 1, engine: "api", name: "One" }] };
  if (sql.includes("INSERT INTO integrations")) {
    const [
      id,
      conversation,
      generation,
      engine,
      provider,
      url,
      tool,
      pin,
      revision,
      workspace_default,
      account_alias,
    ] = params;
    const row = {
      id,
      conversation,
      generation,
      engine,
      provider,
      url,
      tool,
      pin,
      revision,
      workspace_default,
      account_alias,
      enabled: true,
    };
    rows.push(row);
    return { rows: [row] };
  }
  if (sql.startsWith("SELECT FROM integrations"))
    return {
      rowCount: rows.filter((r) => r.tool === params[2] && r.pin === params[3])
        .length,
    };
  if (sql.startsWith("SELECT * FROM integrations")) return { rows };
  if (sql.startsWith("SELECT engine")) return { rows: [{ engine: "api" }] };
  assert.deepEqual(params, ["one"]);
  if (sql.includes("role_label"))
    return {
      rows: [
        {
          role_label: "Developer",
          name: "One",
          instructions: "Never use slack. Check meetings.",
        },
      ],
    };
  if (sql.includes("skill_versions"))
    return { rows: [{ name: "Notes", steps: "Requires: Granola" }] };
  if (sql.includes("FROM integrations"))
    return {
      rows: [
        {
          provider: "custom",
          url: "https://api.githubcopilot.com/mcp/readonly",
        },
      ],
    };
  throw Error("unexpected query");
};
try {
  const { integrations } = await import("../controller/integrations.ts");
  const run = (body) => integrations("one", body, "https://posse.invalid");
  const result = await run({ action: "recommend" });
  assert.equal(result.status, 200);
  assert.equal(result.body.suggestions[0].name, "Granola");
  assert.equal(calls.length, 3);
  assert(result.body.suggestions.some((s) => s.name === "Wispr Flow"));
  const tool = { tool: "list_notes", pin: "a".repeat(64) };
  for (const tools of [
    [],
    [tool, tool],
    [{ ...tool, pin: "bad" }],
    [{ ...tool, tool: "run now" }],
    Array.from({ length: 21 }, (_, i) => ({ ...tool, tool: "read" + i })),
  ]) {
    assert.equal(
      (
        await run({
          action: "installSet",
          provider: "custom",
          url: "https://example.test/mcp",
          tools,
        })
      ).status,
      409,
    );
  }
  assert.equal(
    (
      await run({
        action: "installSet",
        provider: "custom",
        url: "http://localhost",
        tools: [tool],
      })
    ).status,
    409,
  );
  assert.equal(calls.length, 3);
  assert(!result.body.suggestions.some((s) => s.name === "GitHub"));
  const { official } = await import("../controller/official.ts");
  for (const entry of official.filter((e) => e.account?.method === "google")) {
    const { body, status } = await run({ action: "inspect", url: entry.url });
    assert.equal(status, 200);
    assert(body.tools.length);
    const request = {
      action: "installSet",
      generation: 1,
      provider: "custom",
      url: entry.url,
      tools: body.tools.map((t) => ({ tool: t.name, pin: t.fingerprint })),
    };
    globalThis.login = "different";
    assert.equal((await run(request)).status, 409);
    globalThis.login = "fixture";
    assert.equal((await run({ ...request, tools: [tool] })).status, 409);
    const response = await run(request);
    assert.equal(response.status, 200);
    assert.equal(
      response.body.items.filter(
        (i) => i.url === entry.url && i.enabled && !i.workspace_default,
      ).length,
      request.tools.length,
    );
  }
  console.log("Marketplace routes passed");
} finally {
  mocks.deregister();
  rmSync(dir, { recursive: true, force: true });
}
