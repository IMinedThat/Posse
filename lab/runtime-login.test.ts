import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { after, test } from "node:test";

const dir = mkdtempSync(tmpdir() + "/posse-login-");
after(() => rmSync(dir, { recursive: true, force: true }));
process.env.PERSONAL_AI_DATA = dir;
process.env.TEST_WORKSPACE = "1";
process.env.TEST_RUN = randomUUID();
delete process.env.TEST_KEYCHAIN;
const login = await import("../controller/chatgpt-login.ts");
const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});
const encode = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString("base64url");
const origin = "http://127.0.0.1";

async function verifying() {
  const page = new URL(await login.beginLogin(origin)).searchParams;
  const query = new URLSearchParams({
    state: page.get("state")!,
    client_id: "sample",
    code: "example",
  });
  const now = Date.now() / 1000;
  const body =
    encode({ alg: "ES256", kid: "test" }) +
    "." +
    encode({
      iss: "https://auth.openai.com",
      aud: "sample",
      sub: "person",
      nonce: page.get("nonce"),
      iat: now,
      exp: now + 600,
    });
  const signature = sign("sha256", Buffer.from(body), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  let release!: (response: Response) => void;
  const keys = new Promise<Response>((resolve) => (release = resolve));
  let reached!: () => void;
  const checking = new Promise<void>((resolve) => (reached = resolve));
  globalThis.fetch = async (input) => {
    if (String(input).endsWith("/jwks.json")) {
      reached();
      return keys;
    }
    return Response.json({
      id_token: body + "." + signature.toString("base64url"),
      access_token: "sample",
      refresh_token: "refresh",
      token_type: "Bearer",
      scope: "chatgpt.tokens.use.direct",
      expires_in: 3600,
    });
  };
  const result = login.finishLogin(query);
  await checking;
  assert.equal(await login.finishLogin(query), false);
  return async (valid = true) => {
    release(
      Response.json({
        keys: valid
          ? [{ ...publicKey.export({ format: "jwk" }), kid: "test" }]
          : [],
      }),
    );
    return result;
  };
}

const original = globalThis.fetch;
after(() => {
  globalThis.fetch = original;
});

test("cancelling or signing out during verification discards the callback", async () => {
  for (const stop of ["cancel", "sign out"]) {
    const complete = await verifying();
    if (stop === "cancel") login.cancelLogin("Stopped");
    else await login.endLogin();
    assert.equal(await complete(), false);
    assert.deepEqual(await login.loginState(), {
      direct: false,
      signing: false,
      trouble: stop === "cancel" ? "Stopped" : "",
    });
  }
});

test("an older callback cannot finish or report errors for a replacement", async () => {
  const old = await verifying();
  const stale = await verifying();
  const current = await verifying();
  assert.equal(await old(), false);
  assert.equal(await stale(false), false);
  assert.deepEqual(await login.loginState(), {
    direct: false,
    signing: true,
    trouble: "",
  });
  assert.equal(await current(), true);
  assert.equal(await login.accessToken(), "sample");
});
