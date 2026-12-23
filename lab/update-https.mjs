// A whole update with a stand-in app, a throwaway key and a local HTTPS server
// that sends downloads on to another address, as GitHub does. Nothing opens.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  buildOf,
  download,
  install,
  installed,
  latest,
  movable,
  prepare,
  waiting,
} from "../controller/update.mjs";

if (!process.env.NODE_EXTRA_CA_CERTS) {
  // Node only reads extra certificates as it starts.
  const dir = mkdtempSync(join(tmpdir(), "posse-tls-"));
  try {
    const conf = join(dir, "tls.cnf");
    writeFileSync(
      conf,
      "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n",
    );
    const cert = join(dir, "tls.crt");
    execFileSync(
      "openssl",
      [
        ..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost".split(
          " ",
        ),
        "-config",
        conf,
        "-keyout",
        join(dir, "tls.key"),
        "-out",
        cert,
      ],
      { stdio: "pipe" },
    );
    const { status } = spawnSync(process.execPath, [import.meta.filename], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: cert, TLS_DIR: dir },
      stdio: "inherit",
    });
    process.exitCode = status ?? 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} else await rehearse(process.env.TLS_DIR);

async function rehearse(tls) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "posse-feed-")));
  const keys = generateKeyPairSync("ed25519");
  const other = generateKeyPairSync("ed25519");
  const pem = (k) => k.publicKey.export({ type: "spki", format: "pem" });
  const signal = new AbortController().signal;
  const app = join(root, "apps/Posse.app");
  const folder = join(root, "updates");
  let feed, body, meta;
  let signer = keys,
    change = {},
    mode;
  function make(path, build, id = "local.personalai.desktop") {
    const contents = join(path, "Contents");
    mkdirSync(join(contents, "MacOS"), { recursive: true });
    mkdirSync(join(contents, "Resources/updates"), { recursive: true });
    writeFileSync(
      join(contents, "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>launcher</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleVersion</key><string>${build}</string></dict></plist>`,
    );
    copyFileSync("/usr/bin/true", join(contents, "MacOS/launcher"));
    chmodSync(join(contents, "MacOS/launcher"), 0o755);
    writeFileSync(join(contents, "Resources/updates/feed"), feed + "\n");
    writeFileSync(join(contents, "Resources/updates/publisher.pem"), pem(keys));
    execFileSync("codesign", ["--force", "--sign", "-", path], {
      stdio: "pipe",
    });
  }
  async function disk(build, id, spoil) {
    const dir = mkdtempSync(join(root, "disk-"));
    make(join(dir, "Posse.app"), build, id);
    if (spoil)
      writeFileSync(join(dir, "Posse.app/Contents/Resources/extra"), "added");
    const file = dir + ".dmg";
    await promisify(execFile)("hdiutil", [
      ..."create -quiet -volname Posse -fs APFS -format ULMO -srcfolder".split(
        " ",
      ),
      dir,
      file,
    ]);
    rmSync(dir, { recursive: true });
    return readFileSync(file);
  }
  const server = createServer(
    {
      cert: readFileSync(join(tls, "tls.crt")),
      key: readFileSync(join(tls, "tls.key")),
    },
    (req, response) => {
      response.setHeader("connection", "close");
      if (req.url === "/release/latest.json") {
        if (mode === "redirect")
          return response.writeHead(302, { Location: "/elsewhere" }).end();
        if (mode === "large") return response.end("x".repeat(20000));
        const message = JSON.stringify(meta);
        return response.end(
          JSON.stringify({
            message: mode === "changed" ? message + " " : message,
            signature: sign(
              null,
              Buffer.from(message),
              signer.privateKey,
            ).toString("base64"),
          }),
        );
      }
      if (req.url === "/files/Posse.dmg")
        return response
          .writeHead(302, {
            Location:
              mode === "insecure" ? "http://127.0.0.1:9/store/1" : "/store/1",
          })
          .end();
      if (req.url === "/store/1") return response.end(body);
      response.writeHead(404).end();
    },
  );
  await new Promise((ok, fail) =>
    server.once("error", fail).listen(0, "127.0.0.1", ok),
  );
  const origin = "https://127.0.0.1:" + server.address().port;
  feed = origin + "/release/";
  const offer = (dmg, build) => {
    body = dmg;
    meta = {
      product: "Posse",
      platform: "darwin-arm64",
      build,
      version: "0.1.0-beta." + build,
      file: origin + "/files/Posse.dmg",
      size: dmg.length,
      sha256: createHash("sha256").update(dmg).digest("hex"),
      ...change,
    };
  };
  const here = () => installed(join(app, "Contents/Resources/bin/node"));
  const get = async () => {
    const { key } = here();
    const found = await latest(here().feed, key, signal);
    await prepare(await download(found, folder, signal), found, app);
  };
  const untouched = async (build) => {
    assert.equal(await buildOf(app), build);
    assert.deepEqual(readdirSync(join(root, "apps")), ["Posse.app"]);
    assert.deepEqual(readdirSync(folder), []);
  };
  try {
    mkdirSync(join(root, "apps"));
    mkdirSync(folder);
    make(app, 3);
    assert(movable(app));
    assert(!movable("/Volumes/Posse/Posse.app"));
    assert.equal(installed(), undefined, "a checkout never updates itself");
    const [four, old, foreign, spoiled] = await Promise.all([
      disk(4),
      disk(2),
      disk(4, "some.other.app"),
      disk(4, undefined, true),
    ]);
    offer(four, 4);

    // Details nobody but the publisher could have written.
    for (mode of ["changed", "redirect", "large"]) {
      await assert.rejects(get());
      await untouched(3);
    }
    mode = undefined;
    signer = other;
    await assert.rejects(get(), /signature/);
    signer = keys;
    mode = "insecure";
    await assert.rejects(get(), /[Pp]rotocol/);
    await untouched(3);
    mode = undefined;
    console.log("Passed forged details");

    // A download that isn't the announced one.
    for (const bytes of [
      four.subarray(0, -1),
      Buffer.concat([four, four]),
      Buffer.concat([Buffer.from([1]), four.subarray(1)]),
    ]) {
      body = bytes;
      await assert.rejects(get());
      await untouched(3);
    }
    console.log("Passed changed downloads");

    // Signed by the publisher, but not a sound Posse of that build.
    offer(foreign, 4);
    await assert.rejects(get(), /Not a Posse/);
    offer(spoiled, 4);
    await assert.rejects(get());
    offer(four, 5);
    await assert.rejects(get(), /Another build/);
    await untouched(3);
    console.log("Passed wrong apps");

    // An older one can be offered, but never takes over.
    offer(old, 2);
    await get();
    assert.equal(await waiting(app), undefined);
    assert.equal(await install(app), false);
    assert.equal(await buildOf(app), 3);

    offer(four, 4);
    await get();
    assert.equal(await waiting(app), 4);
    // Not while a copy is open.
    const open = spawn("/bin/sh", [
      "-c",
      "sleep 20; :",
      app + "/Contents/MacOS/launcher",
    ]);
    await new Promise((ok) => open.once("spawn", ok));
    assert.equal(await install(app), false);
    open.kill();
    await new Promise((ok) => open.once("exit", ok));
    assert.equal(await buildOf(app), 3);

    // Without its safety copy, or with a damaged app, nothing changes.
    await assert.rejects(
      install(app, () => {
        throw Error("no room");
      }),
      /no room/,
    );
    const next = join(root, "apps/.Posse-next.app");
    writeFileSync(join(next, "Contents/Resources/extra"), "added");
    await assert.rejects(install(app));
    assert.equal(await buildOf(app), 3);
    rmSync(join(next, "Contents/Resources/extra"));

    let copied = 0;
    assert.equal(await install(app, () => copied++), true);
    assert.equal(copied, 1);
    await untouched(4);
    execFileSync("codesign", ["--verify", "--strict", app]);
    assert(existsSync(join(app, "Contents/Resources/updates/feed")));
    assert.equal(await install(app), false);
    console.log("Passed new");
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(root, { recursive: true, force: true });
  }
}
