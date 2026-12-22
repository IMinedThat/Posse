import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
// @ts-ignore the release tool is run directly by Node outside the app
import { authenticate, stage, cached } from "../deploy/release/update.mjs";
const data = Buffer.from("installer");
const meta = {
  product: "Posse",
  platform: "darwin-arm64",
  build: 4,
  expires: 1000,
  size: data.length,
  sha256: createHash("sha256").update(data).digest("hex"),
};
test("signed metadata rejects replay, expiry, platform changes and untrusted publishers", () => {
  const keys = generateKeyPairSync("ed25519");
  const pub = keys.publicKey.export({ type: "spki", format: "pem" });
  const envelope = (entry: object) => {
    const message = JSON.stringify(entry);
    return {
      message,
      signature: sign(null, Buffer.from(message), keys.privateKey).toString(
        "base64",
      ),
    };
  };
  const signed = envelope(meta);
  assert.deepEqual(authenticate(signed, pub, 3, 999), meta);
  assert.throws(() => authenticate(signed, pub, 4, 999));
  assert.throws(() => authenticate(signed, pub, 3, 1000));
  assert.throws(() =>
    authenticate({ ...signed, message: signed.message + " " }, pub, 3, 999),
  );
  assert.throws(() =>
    authenticate(
      signed,
      generateKeyPairSync("ed25519").publicKey.export({
        type: "spki",
        format: "pem",
      }),
      3,
      999,
    ),
  );
  for (const change of [
    { platform: "other" },
    { build: 3 },
    { size: -1 },
    { product: "other" },
  ])
    assert.throws(() =>
      authenticate(envelope({ ...meta, ...change }), pub, 3, 999),
    );
});
test("only complete, approved installers become visible and existing builds survive retries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "posse-updates-"));
  const ok = () => {};
  try {
    for (const body of [
      data.subarray(1),
      Buffer.from("xnstaller"),
      Buffer.concat([data, data]),
    ])
      await assert.rejects(stage(Readable.from([body]), meta, dir, ok));
    await assert.rejects(
      stage(Readable.from([data]), meta, dir, () => {
        throw Error("rejected");
      }),
    );
    assert.deepEqual(readdirSync(dir), []);
    const file = await stage(Readable.from([data]), meta, dir, ok);
    await assert.rejects(stage(Readable.from([data]), meta, dir, ok));
    assert.equal(await cached(dir, meta, ok), file);
    await assert.rejects(cached(dir, { ...meta, sha256: "0".repeat(64) }, ok));
    assert.deepEqual(readFileSync(file), data);
    assert.deepEqual(readdirSync(dir), ["Posse-4.pkg"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(
  "Mac launcher verifies the bundled channel and checks signed metadata over local HTTPS",
  {
    skip: process.platform !== "darwin" || process.arch !== "arm64",
  },
  () => {
    const log = execFileSync(process.execPath, ["lab/update-https.mjs"], {
      encoding: "utf8",
      timeout: 60000,
    });
    assert.match(log, /Passed new/);
  },
);
