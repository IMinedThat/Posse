// npm run build && node --import tsx lab/remote-setup.mjs
// A synthetic host picker, the real two pages and TLS gateway, the Linux
// session functions and a disposable embedded controller with a mock plan.
import { execFileSync, spawn } from "node:child_process";
import { createHash, X509Certificate, randomUUID } from "node:crypto";
import { mkdirSync, existsSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { build } from "vite";
import { ownerGateway } from "../deploy/owner-https.mjs";
import {
  issueOwnerCode,
  consumeOwnerCode,
  browserSession,
  browserAuthorized,
  browserLogout,
} from "../controller/owner-login.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { chromium } from "playwright";
import { fixture } from "./plans.mjs";

if (!existsSync("dist/index.html")) throw Error("Run npm run build first");
async function free() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}
const run = randomUUID(),
  path = `.lab/test-${run}/`;
const web = await free(),
  data = await free(),
  origin = "http://127.0.0.1:" + web;
let server;
async function start(more = {}) {
  server = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "./lab/perf-ports.mjs",
      "controller/main.ts",
    ],
    {
      env: {
        ...process.env,
        TEST_WORKSPACE: "1",
        TEST_FIRST_RUN: "1",
        TEST_NO_LOCAL: "1",
        TEST_RUN: run,
        NATIVE_SMOKE: "0",
        PERF_WEB: String(web),
        PERF_DATA: String(data),
        ...more,
      },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    },
  );
  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
    server.once("exit", () => fail(Error("The controller stopped")));
  });
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
const service = await fixture();
service.plan.answer = (body) => [
  {
    text: JSON.stringify(body.input.at(-1)).includes(
      "This goes to the remote fixture.",
    )
      ? "Hello from the remote fixture."
      : "Welcome.",
  },
];
const listen = async (s) => {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return s.address().port;
};
let gateway, browser, bridge;
const localKey = randomUUID();
try {
  mkdirSync(path, { recursive: true });
  // Trust only this disposable certificate, in this headless browser.
  execFileSync(
    "openssl",
    [
      "req",
      "-new",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      path + "key",
      "-out",
      path + "cert",
    ],
    { stdio: "ignore" },
  );
  const tls = {
    key: readFileSync(path + "key"),
    cert: readFileSync(path + "cert"),
  };
  const pin = createHash("sha256")
    .update(
      new X509Certificate(tls.cert).publicKey.export({
        format: "der",
        type: "spki",
      }),
    )
    .digest("base64");
  browser = await chromium.launch({
    args: ["--ignore-certificate-errors-spki-list=" + pin],
  });
  await start(service.env);
  // Only Docker mounts the owner routes. Reproduce that boundary around the
  // disposable controller without changing the app or using Docker.
  const key = readFileSync(path + "owner", "utf8");
  let session, stream;
  bridge = http.createServer((req, res) => {
    assert(!JSON.stringify(req.headers).includes(localKey));
    assert(!req.headers.cookie);
    if (req.url.startsWith("/events?")) stream = res;
    const token = req.headers.authorization?.slice(7);
    if (req.url === "/owner-login") {
      if (!consumeOwnerCode(path, token)) return res.writeHead(401).end();
      session = browserSession(path);
      return res.end(JSON.stringify({ owner: session }));
    }
    if (token) {
      if (!browserAuthorized(path, token)) return res.writeHead(401).end();
      if (req.url === "/owner-logout") {
        browserLogout(path, token);
        return res.end("{}");
      }
      req.headers.authorization = "Bearer " + key;
    }
    const proxy = http.request(
      origin + req.url,
      {
        headers: { ...req.headers, host: "127.0.0.1:" + web, origin },
        method: req.method,
      },
      (up) => {
        res.writeHead(up.statusCode, up.headers);
        up.pipe(res);
      },
    );
    proxy.on("error", () => res.destroy());
    res.on("close", () => proxy.destroy());
    req.pipe(proxy);
  });
  gateway = ownerGateway(tls, "127.0.0.1", await listen(bridge));
  const remote = "https://127.0.0.1:" + (await listen(gateway));
  const local = await browser.newPage({
    viewport: { width: 375, height: 610 },
  });
  const fixture = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "host-picker",
        resolveId(id) {
          if (id === "picker.tsx") return process.cwd() + "/picker.tsx";
        },
        load(id) {
          if (id.endsWith("/picker.tsx"))
            return `
      import React from "react";
      import {createRoot} from "react-dom/client";
      import {RemoteSetup} from "./ui/remote-setup.tsx";
      function Picker(){
        const [open,set] = React.useState(false);
        return open ? <RemoteSetup onBack={()=>set(false)}/> : <button onClick={()=>set(true)}>Another computer or server</button>;
      }
      createRoot(document.body).render(<Picker/>);
    `;
        },
      },
    ],
    build: { write: false, rollupOptions: { input: "picker.tsx" } },
  });
  let opened;
  await local.route("**/*", (route) => {
    const req = route.request();
    if (req.url() === "http://local.invalid/")
      return route.fulfill({
        contentType: "text/html",
        body: '<html class="desktop"><body></body></html>',
      });
    if (req.url() === "http://local.invalid/open?conversation=main") {
      assert.equal(req.headers().authorization, "Bearer " + localKey);
      opened = req.postDataJSON().url;
      return route.fulfill({ json: { opened: true } });
    }
    return route.abort();
  });
  await local.goto("http://local.invalid/");
  await local.evaluate((k) => {
    sessionStorage.workspace = k;
    localStorage.draft = "untouched";
  }, localKey);
  for (const item of fixture.output) {
    if (item.type === "chunk")
      await local.addScriptTag({ type: "module", content: item.code });
    else if (item.fileName.endsWith(".css"))
      await local.addStyleTag({ content: item.source });
  }
  const click = (p, name) =>
    p.getByRole("button", { name, exact: true }).click();
  await click(local, "Another computer or server");
  const input = local.getByLabel("Server address");
  await local.getByText("Set up a Mac mini or Linux server").click();
  assert(
    await local
      .locator(".remote-setup")
      .evaluate((el) => el.scrollWidth === el.clientWidth),
  );
  for (const value of [
    "http://server",
    "https://user@server",
    "https://server/?token=bad",
    "https://server/#secret",
    "https://server/path",
    "https://server:0",
    "javascript:x",
  ]) {
    await input.fill(value);
    await click(local, "Continue");
    await local.getByRole("alert").waitFor();
    assert(!opened);
  }
  await input.fill(remote);
  await click(local, "Continue");
  await click(local, "Back");
  assert(!opened);
  await click(local, "Continue");
  await click(local, "Open in browser");
  await click(local, "Back to this Mac");
  assert.equal(opened, remote + "/?owner=1");
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === remote
      ? route.continue()
      : route.abort(),
  );
  await page.goto(opened);
  assert.equal(await page.evaluate(() => localStorage.draft), undefined);
  assert.equal(await page.evaluate(() => sessionStorage.workspace), undefined);
  assert.equal(
    await page.evaluate(() => fetch("/desktop").then((r) => r.status)),
    401,
  );
  const hostile = await new Promise((resolve, reject) => {
    const req = https.request(
      remote + "/owner-login",
      {
        method: "POST",
        ca: tls.cert,
        headers: { origin: "https://other.invalid" },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject).end();
  });
  assert.equal(hostile, 403);
  const code = page.getByLabel("Owner code");
  const login = async (value) => {
    await code.fill(value);
    await click(page, "Open workspace");
  };
  await login("owner-" + "x".repeat(32));
  await page.getByText(/didn’t work/).waitFor();
  await page.route("**/owner-login", (route) => route.abort(), { times: 1 });
  await login(issueOwnerCode(path));
  await page.getByText(/Couldn’t reach/).waitFor();
  let release;
  const paused = new Promise((resolve) => (release = resolve));
  await page.route(
    "**/owner-login",
    async (route) => {
      await paused;
      await route.abort();
    },
    { times: 1 },
  );
  await login(issueOwnerCode(path));
  await click(page, "Cancel");
  release();
  await page.getByText(/Cancelled/).waitFor();
  const valid = issueOwnerCode(path);
  await login(valid);
  await page.getByLabel("Name", { exact: true }).fill("Juniper");
  assert(!consumeOwnerCode(path, valid));
  assert.equal(await page.evaluate(() => sessionStorage.workspace), session);
  assert.notEqual(key, session);
  await click(page, "Start chatting");
  const box = page.getByLabel("Message Juniper");
  await box.fill("This goes to the remote fixture.");
  await click(page, "Send");
  await page
    .locator(".turn .reply")
    .getByText("Hello from the remote fixture.")
    .last()
    .waitFor();
  const reconnect = page.waitForResponse(
    (r) => r.url().startsWith(remote + "/events?") && r.ok(),
  );
  stream.destroy();
  await reconnect;
  assert.equal(await page.evaluate(() => sessionStorage.workspace), session);
  await page.reload();
  await page
    .locator(".turn .mine")
    .filter({ hasText: "This goes to the remote fixture." })
    .waitFor();
  await page.locator('[popovertarget="profile-menu"]').click();
  await page.getByText("Sign out of this server").click();
  await code.waitFor();
  assert(!browserAuthorized(path, session));
  assert.deepEqual(
    await local.evaluate(() => [sessionStorage.workspace, localStorage.draft]),
    [localKey, "untouched"],
  );
  assert.deepEqual(errors, []);
  console.log(
    "Remote handoff, HTTPS owner session, first chat, reload, logout and local isolation passed",
  );
} finally {
  await browser?.close();
  for (const s of [gateway, bridge]) {
    s?.close();
    s?.closeAllConnections();
  }
  await stop();
  service.close();
  rmSync(path, { recursive: true, force: true });
}
