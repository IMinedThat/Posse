import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  beginLinear,
  finishLinear,
  linearToken,
  revokeLinear,
  linear,
} from "../controller/linear.ts";
test("Linear OAuth pins provider, callback, bot, generation, expiry and single use", async (t) => {
  const old = process.env.PAI_LINEAR_CLIENT_ID;
  process.env.PAI_LINEAR_CLIENT_ID = "fixture";
  t.after(() => {
    if (old) process.env.PAI_LINEAR_CLIENT_ID = old;
    else delete process.env.PAI_LINEAR_CLIENT_ID;
    revokeLinear("main");
  });
  const url = new URL(beginLinear("main", 4, "http://127.0.0.1:4318")!);
  assert.equal(url.origin, "https://linear.app");
  assert.equal(url.searchParams.get("scope"), "read");
  const state = url.searchParams.get("state")!;
  const callback = new URLSearchParams({ state, code: "example" });
  assert.equal(
    await finishLinear(
      new URLSearchParams({ state: "wrong", code: "example" }),
    ),
    false,
  );
  t.mock.method(
    globalThis,
    "fetch",
    async (address: string, args: RequestInit) => {
      assert.equal(address, "https://api.linear.app/oauth/token");
      assert.equal(args.redirect, "error");
      const form = args.body as URLSearchParams;
      assert.equal(
        form.get("redirect_uri"),
        "http://127.0.0.1:4318/oauth/linear",
      );
      assert.equal(
        createHash("sha256")
          .update(form.get("code_verifier")!)
          .digest("base64url"),
        url.searchParams.get("code_challenge"),
      );
      return Response.json({
        access_token: "fixture-only",
        token_type: "Bearer",
        scope: "read",
      });
    },
  );
  assert.ok(await finishLinear(callback));
  assert.equal(await finishLinear(callback), false);
  assert.equal(linearToken("main", 5, linear), undefined);
  assert.equal(linearToken("scout", 4, linear), undefined);
  assert.equal(linearToken("main", 4, "https://example.com"), undefined);
  assert.equal(linearToken("main", 4, linear, true), "fixture-only");
  assert.equal(linearToken("main", 4, linear), undefined);
  const later = Date.now() + 301000;
  beginLinear("main", 4, "http://127.0.0.1:4318");
  t.mock.method(Date, "now", () => later);
  assert.equal(linearToken("main", 4, linear), undefined);
});

import {
  forget,
  remember,
  session,
  parseLogin,
  tokenFor,
} from "../controller/tool-session.ts";
test("Rotating Linear credentials preserve the selected login and reject expanded scopes", async (t) => {
  const signal = new AbortController().signal;
  const initial = {
    access_token: "test-access",
    token_type: "Bearer",
    expires_in: 5,
    refresh_token: "test-refresh",
    scope: "read",
  };
  assert.equal(parseLogin({ ...initial, expires_in: 0 }, "fixture"), undefined);
  assert.equal(
    parseLogin({ ...initial, scope: ["read", "write"] }, "fixture"),
    undefined,
  );
  remember("test", parseLogin(initial, "fixture")!);
  const id = session("test");
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (address: string, args: RequestInit) => {
      assert.equal(address, "https://api.linear.app/oauth/token");
      assert.equal(args.redirect, "error");
      const data = args.body as URLSearchParams;
      assert.equal(data.get("grant_type"), "refresh_token");
      assert.equal(data.get("client_id"), "fixture");
      assert.equal(
        data.get("refresh_token"),
        calls++ ? "rotated" : "test-refresh",
      );
      return Response.json({
        ...initial,
        scope: calls === 1 ? "read" : "read write",
        access_token: "new-access",
        refresh_token: "rotated",
      });
    },
  );
  assert.equal(await tokenFor("test", signal), "new-access");
  assert.equal(session("test"), id);
  await assert.rejects(tokenFor("test", signal));
  assert.equal(session("test"), null);
  assert.equal(calls, 2);
});
test("Disconnect wins during refresh", async (t) => {
  const data = {
    access_token: "test-only",
    token_type: "Bearer",
    expires_in: 2,
    refresh_token: "test-refresh",
  };
  remember("test", parseLogin(data, "fixture")!);
  t.mock.method(globalThis, "fetch", async () => {
    forget("test");
    return Response.json(data);
  });
  await assert.rejects(tokenFor("test", new AbortController().signal));
  assert.equal(session("test"), null);
});
