import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import http, { createServer } from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import type { AddressInfo } from "node:net";

// Everything goes to a stand-in on this computer. No service is contacted.
const url = "https://mcp.notion.com/mcp",
  home = "https://mcp.notion.com";
const posts: { path: string; body: Record<string, string> }[] = [];
let forbidden: unknown;
let life = 3600,
  refuse = 0,
  issuer = home;
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const answer = (body: object, status = 200) =>
    res.writeHead(status).end(JSON.stringify(body));
  const path = req.url!;
  if (path.startsWith("/v4/spreadsheets/")) {
    if (
      req.method !== "GET" ||
      req.headers.host !== "sheets.googleapis.com" ||
      req.headers.authorization !== "Bearer sheet-fixture"
    )
      return answer({}, 401);
    if (forbidden) return answer({ error: forbidden }, 403);
    return answer({ path, values: [[42]] });
  }
  if (path === "/mcp/readonly") {
    const { method, id } = JSON.parse(raw);
    if (forbidden) return answer({}, 403);
    if (
      req.headers.authorization !== "Bearer github_pat_" + "x".repeat(30) ||
      !req.headers["x-mcp-tools"]
    )
      return answer({}, 401);
    if (method === "initialize")
      return answer({ id, result: { protocolVersion: "2025-03-26" } });
    if (method === "tools/list")
      return answer({
        id,
        result: {
          tools: [true, false].map((readOnlyHint) => ({
            name: readOnlyHint ? "search_repositories" : "write",
            annotations: { readOnlyHint },
            inputSchema: { type: "object" },
          })),
        },
      });
    return answer({}, 202);
  }
  if (path === "/.well-known/oauth-protected-resource/connect/mcp")
    return answer({
      resource: "https://api.wisprflow.ai/connect/mcp",
      authorization_servers: ["https://mcp-auth.wisprflow.com"],
    });
  if (
    path === "/.well-known/oauth-authorization-server" &&
    req.headers.host === "mcp-auth.wisprflow.com"
  ) {
    const issuer = "https://mcp-auth.wisprflow.com";
    return answer({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      registration_endpoint: issuer + "/register",
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
  }
  if (path === "/.well-known/oauth-protected-resource/mcp")
    return answer({ resource: url, authorization_servers: [home] });
  if (path === "/.well-known/oauth-authorization-server")
    return answer({
      issuer,
      authorization_endpoint: home + "/authorize",
      token_endpoint: home + "/token",
      registration_endpoint: home + "/register",
      revocation_endpoint: home + "/revoke",
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
  if (req.method !== "POST") return answer({}, 404);
  const body =
    path === "/register"
      ? JSON.parse(raw)
      : Object.fromEntries(new URLSearchParams(raw));
  posts.push({ path, body });
  if (path === "/register") return answer({ client_id: "client:1" }, 201);
  if (path === "/token")
    return refuse
      ? answer({ error: "invalid_grant" }, refuse)
      : answer({
          ...(body.client_secret && {
            scope: "https://www.googleapis.com/auth/gmail.readonly",
          }),
          token_type: "Bearer",
          access_token: "person:grant:" + posts.length,
          refresh_token: "refresh-" + posts.length,
          expires_in: life,
        });
  answer({});
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address() as AddressInfo;
dns.resolve4 = (async () => ["93.184.216.34"]) as never;
https.request = ((options: http.RequestOptions, done: never) =>
  http.request(
    { ...options, hostname: "127.0.0.1", port, agent: false },
    done,
  )) as never;
syncBuiltinESMExports();
process.env.TEST_WORKSPACE = "1";
process.env.TEST_RUN = randomUUID();
const {
  beginSignIn,
  finishSignIn,
  signedIn,
  accounts,
  accountToken,
  expireAccount,
  signOut,
} = await import("../controller/signin.ts");
const { root } = await import("../controller/workspace.ts");
test.after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});
const origin = "http://127.0.0.1:4318";
async function begin(label = "") {
  return new URL(await beginSignIn(url, label, origin)).searchParams;
}
const back = (state: string, more = {}) =>
  finishSignIn(
    new URLSearchParams({ state, code: "example", iss: home, ...more }),
  );

test("signing in is bound to one page, one answer and one service", async () => {
  const asked = await begin();
  assert.equal(posts[0].path, "/register");
  assert.deepEqual(posts[0].body.redirect_uris, [origin + "/oauth/connect"]);
  assert.equal(asked.get("resource"), url);
  assert.equal(asked.get("scope"), "default");
  const state = asked.get("state")!;
  assert.equal(await back("wrong"), undefined);
  assert.equal(await back(state, { iss: "https://other.test" }), undefined);
  assert.equal(await back(state), undefined, "a used page can't be reused");
  const older = await begin();
  const next = await begin();
  assert.equal(await back(older.get("state")!), undefined);
  assert.equal(
    posts.filter((p) => p.path === "/register").length,
    1,
    "Posse introduces itself once",
  );
  assert.equal(await back(next.get("state")!), "Notion");
  const sent = posts.at(-1)!.body;
  assert.equal(sent.redirect_uri, origin + "/oauth/connect");
  assert.equal(
    createHash("sha256").update(sent.code_verifier).digest("base64url"),
    next.get("code_challenge"),
  );
  assert.ok(signedIn(url));
  assert.equal(signedIn(url, "Work"), null);
  assert.equal(signedIn("https://mcp.linear.app/mcp/readonly"), null);
  assert.ok(!JSON.stringify(accounts()).includes("grant"));
  assert.match((await accountToken(url))!, /^person:grant:/);
});
test("a pass renews once and keeps the same sign-in", async () => {
  const id = signedIn(url),
    before = posts.length;
  expireAccount(url);
  const [a, b] = await Promise.all([accountToken(url), accountToken(url)]);
  assert.equal(a, b);
  assert.equal(posts.length, before + 1);
  assert.equal(posts.at(-1)!.body.grant_type, "refresh_token");
  assert.equal(signedIn(url), id);
  // A busy service isn't a reason to sign someone out.
  refuse = 503;
  expireAccount(url);
  await assert.rejects(accountToken(url), /busy/);
  assert.equal(signedIn(url), id);
  refuse = 400;
  await assert.rejects(accountToken(url), /Sign in to Notion again/);
  assert.equal(signedIn(url), null);
  refuse = 0;
});
test("signing out wins over a renewal and tells the service", async () => {
  life = 1;
  await back((await begin("Work")).get("state")!);
  assert.ok(signedIn(url, "Work"));
  const late = assert.rejects(accountToken(url, "Work"), /again/);
  await signOut(url, "Work");
  await late;
  assert.equal(signedIn(url, "Work"), null);
  assert.ok(posts.some((p) => p.path === "/revoke"));
});
test("a service that isn't who it should be gets no sign-in page", async () => {
  issuer = "https://other.test";
  await assert.rejects(beginSignIn(url, "", origin), /didn’t open/);
  await assert.rejects(
    beginSignIn("https://mcp.exa.ai/mcp", "", origin),
    /doesn’t have/,
  );
});

test("Google web clients use the exact local callback, PKCE and separate refresh credentials", async () => {
  const gmail = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
  const web = {
    client_id: "fixture.apps.googleusercontent.com",
    client_secret: "fixture-only",
    redirect_uris: [origin + "/oauth/connect"],
    token_uri: "https://other.test/",
  };
  await assert.rejects(
    beginSignIn(gmail, "", origin + "0", JSON.stringify({ web })),
    /redirect/,
  );
  const page = new URL(
    await beginSignIn(gmail, "", origin, JSON.stringify({ web })),
  );
  assert.equal(page.origin, "https://accounts.google.com");
  assert.equal(
    page.searchParams.get("scope"),
    "https://www.googleapis.com/auth/gmail.readonly",
  );
  assert.equal(page.searchParams.get("access_type"), "offline");
  assert.ok(!page.href.includes(web.client_secret));
  assert.equal(
    await back(page.searchParams.get("state")!, { iss: page.origin }),
    "Gmail",
  );
  assert.equal(posts.at(-1)?.body.client_secret, web.client_secret);
  assert.equal(
    createHash("sha256")
      .update(posts.at(-1)!.body.code_verifier)
      .digest("base64url"),
    page.searchParams.get("code_challenge"),
  );
  expireAccount(gmail);
  await accountToken(gmail);
  assert.equal(posts.at(-1)?.body.client_secret, web.client_secret);
  assert.equal(posts.at(-1)?.body.resource, undefined);
  assert.ok(!JSON.stringify(accounts()).includes(web.client_secret));
  await signOut(gmail);
  assert.equal(signedIn(gmail), null);
});

test("GitHub validates a fine-grained token before saving and filters writes", async () => {
  const github = "https://api.githubcopilot.com/mcp/readonly";
  const token = "github_pat_" + "x".repeat(30);
  await assert.rejects(beginSignIn(github, "", origin, "wrong"));
  await assert.rejects(beginSignIn(github, "", origin, token + "x"));
  assert.equal(signedIn(github), null);
  await beginSignIn(github, "", origin, token);
  assert.equal(await accountToken(github), token);
  const { inspect } = await import("../controller/remote.ts");
  const { tools } = await inspect(github, AbortSignal.timeout(2000), token);
  assert.deepEqual(
    tools.map((t) => t.name),
    ["search_repositories"],
  );
  assert.ok(!JSON.stringify(accounts()).includes(token));
  // It may not read one thing. That doesn't take the token away, so whatever
  // else it is for goes on working.
  const { AccessError } = await import("../controller/remote.ts");
  forbidden = {};
  await assert.rejects(
    inspect(github, AbortSignal.timeout(2000), token),
    (e: Error) => !(e instanceof AccessError) && /didn’t allow/.test(e.message),
  );
  forbidden = undefined;
  assert.equal(await accountToken(github), token);
  await signOut(github);
  assert.equal(await accountToken(github), undefined);
});
test("Wispr discovery binds the meeting server to its own issuer", async () => {
  const wispr = "https://api.wisprflow.ai/connect/mcp";
  const page = new URL(await beginSignIn(wispr, "", origin));
  assert.equal(page.origin, "https://mcp-auth.wisprflow.com");
  assert.equal(page.searchParams.get("resource"), wispr);
  assert.equal(page.searchParams.get("scope"), "openid offline_access");
  assert.equal(
    await back(page.searchParams.get("state")!, { iss: page.origin }),
    "Wispr Flow",
  );
  await signOut(wispr);
});
test("a pinned Sheets read sends a GET to Google and rejects changed grants", async () => {
  const { managedRead } = await import("../controller/managed.ts");
  const { inspect } = await import("../controller/remote.ts");
  const url = "https://sheets.googleapis.com/v4/spreadsheets";
  const signal = AbortSignal.timeout(2000);
  const token = "sheet-fixture";
  const {
    tools: [tool],
  } = await inspect(url, signal, token);
  const row = {
    url,
    provider: "custom",
    tool: tool.name,
    pin: tool.fingerprint,
    schema_hash: null,
  };
  const args = { spreadsheetId: "fixture", range: "Test tab!A1:A2" };
  const { result } = await managedRead(row, args, signal, token);
  assert.deepEqual(JSON.parse(result), {
    path: "/v4/spreadsheets/fixture/values/Test%20tab!A1%3AA2?",
    values: [[42]],
  });
  await assert.rejects(
    managedRead({ ...row, pin: "changed" }, args, signal, token),
    /changed/,
  );
  await assert.rejects(
    managedRead(row, args, signal, "wrong-token"),
    /Reconnect Google/,
  );
  // Google says no in several ways, and each has its own remedy.
  for (const [said, help] of [
    [
      { message: "x", details: [{ reason: "SERVICE_DISABLED" }] },
      /Turn on the Google Sheets API/,
    ],
    [
      { message: "Request had insufficient authentication scopes." },
      /missing a permission.*Sign out and in/,
    ],
    [
      { message: "The caller does not have permission" },
      /Check that this account can open it/,
    ],
    [{ errors: [{ reason: "rateLimitExceeded" }] }, /limit/],
  ] as const) {
    forbidden = said;
    await assert.rejects(managedRead(row, args, signal, token), help);
  }
  forbidden = undefined;
});
