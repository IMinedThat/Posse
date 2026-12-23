// A packaged Posse updates itself in a throwaway folder: the real controller
// and database, a real disk image and a real restart. The apps' window program
// is replaced, so nothing appears on the screen.
//   node lab/update-app.mjs /path/to/Posse.app
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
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
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { buildOf } from "../controller/update.mjs";

const run = promisify(execFile);
const root = realpathSync(mkdtempSync(join(tmpdir(), "posse-app-")));
const app = join(root, "Posse.app");
const data = join(root, "data");
const keys = generateKeyPairSync("ed25519");
const conf = join(root, "tls.cnf"),
  cert = join(root, "tls.crt");
writeFileSync(
  conf,
  "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n",
);
execFileSync(
  "openssl",
  [
    ..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost".split(
      " ",
    ),
    "-config",
    conf,
    "-keyout",
    join(root, "tls.key"),
    "-out",
    cert,
  ],
  { stdio: "pipe" },
);
const served = {};
const server = createServer(
  { cert: readFileSync(cert), key: readFileSync(join(root, "tls.key")) },
  (req, res) => {
    res.setHeader("connection", "close");
    const body = served[req.url];
    if (!body) return res.writeHead(404).end();
    res.end(body);
  },
);
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = "https://127.0.0.1:" + server.address().port + "/";

// The launcher only leaves a note, for when the updated app is opened again.
async function make(path, build) {
  await run("/bin/cp", ["-cR", resolve(process.argv[2]), path]);
  const contents = join(path, "Contents");
  const plist = (...args) =>
    run("/usr/libexec/PlistBuddy", [
      "-c",
      args.join(" "),
      join(contents, "Info.plist"),
    ]);
  await plist("Set", ":CFBundleVersion", build);
  await plist("Add", ":LSUIElement", "bool", "true");
  const source = join(root, "launcher-" + build + ".c");
  writeFileSync(
    source,
    `#include <stdio.h>\nint main(void){FILE*f=fopen("${root}/opened","w");fputs("${build}",f);return fclose(f);}`,
  );
  await run("cc", [source, "-o", join(contents, "MacOS/launcher")]);
  mkdirSync(join(contents, "Resources/updates"), { recursive: true });
  writeFileSync(join(contents, "Resources/updates/feed"), origin + "\n");
  writeFileSync(
    join(contents, "Resources/updates/publisher.pem"),
    keys.publicKey.export({ type: "spki", format: "pem" }),
  );
  await run("codesign", ["--force", "--sign", "-", path]);
}
async function publish(build) {
  const dir = join(root, "disk-" + build);
  mkdirSync(dir);
  await make(join(dir, "Posse.app"), build);
  const file = join(root, build + ".dmg");
  await run("hdiutil", [
    ..."create -quiet -volname Posse -fs APFS -format UDZO -srcfolder".split(
      " ",
    ),
    dir,
    file,
  ]);
  rmSync(dir, { recursive: true });
  served["/Posse-" + build + ".dmg"] = readFileSync(file);
}
function announce(build) {
  const dmg = served["/Posse-" + build + ".dmg"];
  const message = JSON.stringify({
    product: "Posse",
    platform: "darwin-arm64",
    build,
    version: "0.1.0-beta." + build,
    file: origin + "Posse-" + build + ".dmg",
    size: dmg.length,
    sha256: createHash("sha256").update(dmg).digest("hex"),
  });
  served["/latest.json"] = JSON.stringify({
    message,
    signature: sign(null, Buffer.from(message), keys.privateKey).toString(
      "base64",
    ),
  });
}
// Stands in for the window: it starts the controller, holds its input open and
// is what Restart to update closes.
async function open() {
  const resources = join(app, "Contents/Resources");
  const window = spawn(
    process.execPath,
    [
      "-e",
      `const c=require("child_process").spawn(process.argv[1],["controller/desktop.mjs","--host","--check"],{stdio:["pipe","inherit","inherit","pipe"],detached:true});
       console.log("host "+c.pid);let key="";c.stdio[3].on("data",d=>key+=d).on("end",()=>console.log("key "+key));
       process.stdin.resume().on("end",()=>process.exit());`,
      join(resources, "bin/node"),
    ],
    {
      cwd: resources,
      env: {
        HOME: process.env.HOME,
        PATH: join(resources, "bin") + ":/usr/bin:/bin:/usr/sbin:/sbin",
        PERSONAL_AI_DATA: data,
        TEST_UPDATES: "1",
        TEST_NO_LOCAL: "1",
        TEST_FIRST_RUN: "1",
        NODE_EXTRA_CA_CERTS: cert,
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  let log = "";
  window.stdout.on("data", (d) => (log += d));
  const until = async (test, what) => {
    for (let i = 0; i < 600; i++) {
      const found = await test();
      if (found) return found;
      await delay(100);
    }
    throw Error("Timed out: " + what + "\n" + log.replace(/key .*/, "key"));
  };
  const key = (
    await until(() => /key ([a-f0-9]{64})/.exec(log), "Posse started")
  )[1];
  const host = Number(/host (\d+)/.exec(log)[1]);
  const ask = async (input) => {
    const r = await fetch("http://127.0.0.1:4328/updates", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify(input),
    });
    return { status: r.status, ...(r.ok ? await r.json() : {}) };
  };
  return {
    ask,
    window,
    until,
    // The host is done once it has put the new app in place.
    gone: () =>
      until(() => {
        try {
          return process.kill(host, 0) && false;
        } catch {
          return true;
        }
      }, "Posse closed"),
  };
}
const ready = (p) =>
  p.until(
    async () => (await p.ask({ op: "status" })).state === "ready",
    "ready",
  );
try {
  mkdirSync(data);
  await Promise.all([make(app, 3), publish(4), publish(5)]);
  announce(4);

  // Quitting installs what was downloaded in the background.
  let posse = await open();
  await ready(posse);
  assert.equal(await buildOf(app), 3, "nothing changes while Posse is open");
  posse.window.stdin.end();
  await posse.gone();
  assert.equal(await buildOf(app), 4);
  assert(!existsSync(join(root, "opened")), "quitting doesn't reopen Posse");
  console.log("Passed quit");

  // Off means no look, no download and nothing installed on the way out.
  announce(5);
  posse = await open();
  await ready(posse);
  assert.equal((await posse.ask({ op: "automatic", on: false })).auto, false);
  assert.equal((await posse.ask({ op: "restart" })).status, 409);
  posse.window.stdin.end();
  await posse.gone();
  assert.equal(await buildOf(app), 4);
  console.log("Passed off");

  // When the new app can't take its place, the one people had opens again.
  posse = await open();
  await ready(posse);
  const spoiled = join(root, ".Posse-next.app/Contents/Resources/extra");
  writeFileSync(spoiled, "added");
  assert.equal((await posse.ask({ op: "restart" })).status, 200);
  await posse.gone();
  assert.equal(await buildOf(app), 4);
  await posse.until(() => existsSync(join(root, "opened")), "opened again");
  assert.equal(readFileSync(join(root, "opened"), "utf8"), "4");
  rmSync(join(root, "opened"));
  rmSync(spoiled);
  console.log("Passed refused");

  // The button closes the window, updates and opens Posse again.
  posse = await open();
  await ready(posse);
  assert.equal((await posse.ask({ op: "restart" })).status, 200);
  await posse.gone();
  assert(posse.window.signalCode || posse.window.exitCode !== null);
  assert.equal(await buildOf(app), 5);
  await posse.until(() => existsSync(join(root, "opened")), "opened again");
  assert.equal(readFileSync(join(root, "opened"), "utf8"), "5");
  execFileSync("codesign", ["--verify", "--strict", "--deep", app]);

  posse = await open();
  await posse.until(
    async () => (await posse.ask({ op: "status" })).checked,
    "looked",
  );
  assert.equal((await posse.ask({ op: "status" })).state, "current");
  posse.window.stdin.end();
  await posse.gone();
  assert.deepEqual(
    readdirSync(root).filter((name) => name.startsWith(".")),
    [],
  );
  console.log("Passed restart");
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(root, { recursive: true, force: true });
}
