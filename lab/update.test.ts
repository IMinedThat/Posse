import test from "node:test";
import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  authenticate,
  installed,
  releaseDirectory,
} from "../controller/update.mjs";
import { beforeUpdate } from "../controller/snapshot.mjs";

const meta = {
  product: "Posse",
  platform: "darwin-arm64",
  build: 4,
  version: "0.1.0-beta.4",
  file: "https://example.com/Posse.dmg",
  size: 9,
  sha256: "a".repeat(64),
};
const pem = (keys: ReturnType<typeof generateKeyPairSync>) =>
  keys.publicKey.export({ type: "spki", format: "pem" }) as string;
test("only the publisher can describe an update", () => {
  const keys = generateKeyPairSync("ed25519");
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
  assert.deepEqual(authenticate(signed, pem(keys)), meta);
  assert.throws(() =>
    authenticate({ ...signed, message: signed.message + " " }, pem(keys)),
  );
  assert.throws(() =>
    authenticate(signed, pem(generateKeyPairSync("ed25519"))),
  );
  assert.throws(() => authenticate(null, pem(keys)));
  for (const change of [
    { platform: "other" },
    { product: "other" },
    { build: 0 },
    { build: "4" },
    { size: -1 },
    { size: 3 * 1024 ** 3 },
    { sha256: "x" },
    { version: "<b>4</b>" },
    { file: "http://example.com/Posse.dmg" },
    { file: "file:///tmp/Posse.dmg" },
  ])
    assert.throws(() =>
      authenticate(envelope({ ...meta, ...change }), pem(keys)),
    );
});
test("the update address is a plain secure folder", () => {
  releaseDirectory("https://example.com/posse/");
  for (const feed of [
    "http://example.com/posse/",
    "https://example.com/posse",
    "https://name:secret@example.com/posse/",
    "https://example.com/posse/?a=1",
  ])
    assert.throws(() => releaseDirectory(feed));
});
test("a checkout has no update channel, and the published key is public", () => {
  assert.equal(installed(), undefined);
  const key = readFileSync("deploy/release/publisher.pub", "utf8");
  assert.match(key, /^-----BEGIN PUBLIC KEY-----\n[\w+/=]{60}\n-----END/);
});
test("the chats from before the latest update are kept, never from an open workspace", () => {
  const root = mkdtempSync(join(tmpdir(), "posse-before-"));
  const chats = (dir: string) =>
    readFileSync(join(root, dir, "postgres/chats"), "utf8");
  try {
    beforeUpdate(root);
    assert.deepEqual(readdirSync(root), []);
    mkdirSync(join(root, "postgres"));
    writeFileSync(join(root, "postgres/PG_VERSION"), "19");
    for (const text of ["one", "two"]) {
      writeFileSync(join(root, "postgres/chats"), text);
      beforeUpdate(root);
      assert.equal(chats("before-update"), text);
    }
    writeFileSync(join(root, "postgres/chats"), "three");
    writeFileSync(join(root, "postgres/postmaster.pid"), "1");
    assert.throws(() => beforeUpdate(root));
    assert.equal(chats("before-update"), "two");
    assert.deepEqual(readdirSync(root).sort(), ["before-update", "postgres"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test(
  "a stand-in app updates itself over local HTTPS and refuses everything else",
  { skip: process.platform !== "darwin" || process.arch !== "arm64" },
  async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["lab/update-https.mjs"],
      { timeout: 170000 },
    );
    assert.match(stdout, /Passed new/);
  },
);
