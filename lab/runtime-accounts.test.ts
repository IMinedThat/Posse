import { test, after } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { isolate, keychain } from "./runtime-fixtures.ts";

isolate("./keychain.ts");
const { resolve4 } = dns,
  { request } = https;
after(() => {
  dns.resolve4 = resolve4;
  https.request = request;
  syncBuiltinESMExports();
});
dns.resolve4 = (async () => ["93.184.216.34"]) as never;
const issuer = "https://mcp.notion.com",
  url = issuer + "/mcp";
const responses: Record<string, object> = {
  "/.well-known/oauth-protected-resource/mcp": {
    resource: url,
    authorization_servers: [issuer],
  },
  "/.well-known/oauth-authorization-server": {
    issuer,
    authorization_endpoint: issuer + "/authorize",
    token_endpoint: issuer + "/token",
    registration_endpoint: issuer + "/register",
    code_challenge_methods_supported: ["S256"],
  },
  "/register": { client_id: "sample" },
  "/token": { token_type: "Bearer", access_token: "sample-token" },
};
https.request = (({ path }: { path: string }, done: (res: Readable) => void) =>
  Object.assign(new EventEmitter(), {
    end() {
      assert.ok(responses[path]);
      done(
        Object.assign(Readable.from([JSON.stringify(responses[path])]), {
          statusCode: 200,
        }),
      );
    },
  })) as never;
syncBuiltinESMExports();
const signIn = await import("../controller/signin.ts");
const { speech } = await import("../controller/speech.ts");

test("a grant without a lifetime or refresh token survives sealed storage", async () => {
  const page = new URL(await signIn.beginSignIn(url, "", "http://127.0.0.1"));
  const state = page.searchParams.get("state")!;
  assert.ok(
    await signIn.finishSignIn(new URLSearchParams({ state, code: "example" })),
  );
  assert.equal(await signIn.accountToken(url), "sample-token");
  const fresh: typeof signIn = await import(
    "../controller/signin.ts" + "?restart"
  );
  assert.equal(fresh.signedIn(url), null);
  await fresh.loadAccounts();
  assert.ok(fresh.signedIn(url));
  assert.equal(await fresh.accountToken(url), "sample-token");
  fresh.expireAccount(url);
  await assert.rejects(fresh.accountToken(url));
  assert.equal(fresh.signedIn(url), null);
});

test("disconnect retries a failed Keychain lookup and deletes the saved key", async () => {
  const source = "google";
  const disconnect = () => speech({ op: "disconnect", source });
  keychain.set(source, "locked");
  assert.equal((await disconnect()).status, 502);
  keychain.set(source, "example-key");
  assert.equal((await disconnect()).status, 200);
  assert.equal(keychain.has(source), false);
  assert.equal((await disconnect()).status, 200);
});

test("older sealed grants distinguish unknown lifetime from explicit expiry", async () => {
  const { sealed } = await import("../controller/sealed.ts");
  const { root } = await import("../controller/workspace.ts");
  const saved = sealed(root + "/accounts.enc", "library");
  const grant = {
    url,
    client: "sample",
    renewAt: issuer + "/token",
    resource: url,
    token: "prior-token",
  };
  await saved.save([
    { ...grant, id: "one", label: "unknown", expires: Infinity },
    { ...grant, id: "two", label: "expired", expires: 0 },
  ]);
  const fresh: typeof signIn = await import(
    "../controller/signin.ts" + "?legacy"
  );
  await fresh.loadAccounts();
  assert.equal(await fresh.accountToken(url, "unknown"), "prior-token");
  await assert.rejects(fresh.accountToken(url, "expired"));
});
