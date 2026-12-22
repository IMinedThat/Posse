// Disposable local HTTPS rehearsal. No real publisher key or installed app.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { checkChannel } from "../deploy/release/channel.mjs";

const root = mkdtempSync(join(tmpdir(), "posse-feed-"));
const run = promisify(execFile);
const app = join(root, "Posse.app");
const res = join(app, "Contents/Resources");
const dir = join(res, "updates");
const key = join(root, "tls.key");
const cert = join(root, "tls.crt");
const data = Buffer.from("unsigned test installer");
const keys = generateKeyPairSync("ed25519");
const requests = [];
let mode;
function envelope() {
  const message = JSON.stringify({
    product: "Posse",
    platform: "darwin-arm64",
    build: mode === "old" ? 2 : mode === "new" ? 4 : 3,
    expires: Date.now() + (mode === "expired" ? -60000 : 60000),
    size: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
  });
  const signature = sign(null, Buffer.from(message), keys.privateKey).toString(
    "base64",
  );
  return JSON.stringify({
    message: mode === "changed" ? message + " " : message,
    signature,
  });
}
let server;
try {
  const conf = join(root, "tls.cnf");
  writeFileSync(
    conf,
    "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n",
  );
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
      "/CN=localhost",
      "-config",
      conf,
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  server = createServer(
    { cert: readFileSync(cert), key: readFileSync(key) },
    (req, response) => {
      requests.push(req.url);
      if (req.url === "/release/Posse-4.pkg") return response.end(data);
      if (req.url !== "/release/latest.json")
        return response.writeHead(404).end();
      if (mode === "redirect")
        return response.writeHead(302, { Location: "/other" }).end();
      response.end(mode === "large" ? "x".repeat(16385) : envelope());
    },
  );
  await new Promise((ok, fail) =>
    server.once("error", fail).listen(0, "127.0.0.1", ok),
  );
  const feed = "https://127.0.0.1:" + server.address().port + "/release/";
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(res, "bin"));
  symlinkSync(process.execPath, join(res, "bin/node"));
  writeFileSync(
    join(app, "Contents/Info.plist"),
    '<plist version="1.0"><dict><key>CFBundleVersion</key><string>3</string></dict></plist>',
  );
  const pub = join(root, "public.pem");
  writeFileSync(pub, keys.publicKey.export({ type: "spki", format: "pem" }));
  copyFileSync(pub, join(dir, "publisher.pem"));
  writeFileSync(join(dir, "feed"), feed + "\n");
  for (const name of ["update.mjs", "check-update.sh"])
    copyFileSync("deploy/release/" + name, join(dir, name));
  const config = {
    POSSE_BUILD_NUMBER: "3",
    POSSE_FEED: feed,
    POSSE_PUBLISHER_KEY: pub,
  };
  checkChannel(res, "3", config);
  assert.throws(() => checkChannel(res, "2", config));
  assert.throws(() =>
    checkChannel(res, "3", { ...config, POSSE_FEED: feed + "other/" }),
  );
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    NODE_EXTRA_CA_CERTS: cert,
    ...config,
  };
  await run(process.execPath, ["deploy/release/channel.mjs", app], { env });
  for (mode of [
    "current",
    "old",
    "changed",
    "expired",
    "redirect",
    "large",
    "new",
  ]) {
    requests.length = 0;
    const result = run("/bin/bash", [join(dir, "check-update.sh"), app], {
      env,
      timeout: 15000,
    });
    if (mode === "current") assert.match((await result).stdout, /up to date/);
    else
      await assert.rejects(
        result,
        {
          old: /outdated release/,
          expired: /expired/,
          changed: /Invalid release signature/,
          redirect: /fetch failed/,
          large: /Oversized metadata/,
          new: /pkgutil/,
        }[mode],
      );
    assert.deepEqual(
      requests,
      mode === "new"
        ? ["/release/latest.json", "/release/Posse-4.pkg"]
        : ["/release/latest.json"],
    );
    console.log("Passed", mode);
  }
  assert.deepEqual(readdirSync(join(root, "Library/Caches/Posse/Updates")), []);
  writeFileSync(
    join(dir, "publisher.pem"),
    generateKeyPairSync("ed25519").publicKey.export({
      type: "spki",
      format: "pem",
    }),
  );
  assert.throws(() => checkChannel(res, "3", config), /publisher/);
  copyFileSync(pub, join(dir, "publisher.pem"));
  writeFileSync(join(dir, "update.mjs"), "");
  assert.throws(() => checkChannel(res, "3", config), /scripts/);
} finally {
  server?.close();
  rmSync(root, { recursive: true, force: true });
}
