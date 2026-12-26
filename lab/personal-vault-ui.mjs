// Portless. Bundle just this panel and route its requests to a disposable vault.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { build } from "esbuild";
import { chromium } from "playwright";
import { fixture } from "./personal-vault-fixture.mjs";
import { vaultHttp } from "../controller/personal-vault-http.ts";

const f = fixture();
const browser = await chromium.launch({ headless: true });
try {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
 import {createRoot} from "react-dom/client";
 import "./ui/style.css";import "./ui/desktop.css";import "./ui/settings.css";
 import {PersonalVaultPanel} from "./ui/personal-vault.tsx";
 import {VaultAccess} from "./ui/vault-access.tsx";
 createRoot(document.querySelector("main")).render(<PersonalVaultPanel bots={${JSON.stringify(f.bots)}}/>);
 window.showAccess=(bot)=>createRoot(document.querySelector("#access")).render(<VaultAccess bot={bot}/>);`,
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "unused",
    loader: { ".woff2": "empty", ".png": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const page = await browser.newPage({ acceptDownloads: true });
  const said = [];
  page.on("console", (m) => said.push(m.text()));
  page.on("pageerror", (e) => said.push(String(e)));
  // Nothing typed or shown may stay in the page, its boxes or its storage.
  const gone = async (...words) => {
    const left = await page.evaluate(() =>
      [
        document.documentElement.outerHTML,
        ...[...document.querySelectorAll("input,textarea")].map((x) => x.value),
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
        location.href,
        document.title,
      ].join("\n"),
    );
    for (const word of words)
      assert.ok(!(left + said.join("\n")).includes(word), word + " is left");
  };
  // Each passphrase takes a moment on purpose, and longer on a busy computer.
  page.setDefaultTimeout(15000);
  // Holds a change back for as long as a check needs.
  let slow, go;
  // How long the next look at one entry says that the vault stays open.
  let soon;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.url() === "https://vault.test/")
      return route.fulfill({
        contentType: "text/html",
        body: '<div data-live><div role="dialog"><div class="preferences"><nav></nav><main class="preference-page"></main><section id="access"></section></div></div></div>',
      });
    if (req.url() !== "https://vault.test/personal-vault") return route.abort();
    if (req.postDataJSON().op === "edit") await slow;
    const input = Object.assign(Readable.from([req.postData()]), {
      method: req.method(),
      headers: req.headers(),
    });
    const { body, status } = await vaultHttp(
      input,
      req.headers().authorization === "Bearer fixture",
      f.call,
    );
    if (soon && req.postDataJSON().op === "details") {
      body.left = soon;
      soon = undefined;
    }
    return route.fulfill({ status, json: body });
  });
  await page.goto("https://vault.test/");
  await page.evaluate(() => (sessionStorage.workspace = "fixture"));
  await page.addStyleTag({
    content: outputFiles.find((o) => o.path.endsWith(".css")).text,
  });
  await page.addScriptTag({
    content: outputFiles.find((o) => o.path.endsWith(".js")).text,
  });
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const fill = (name, value) =>
    page.locator('[name="' + name + '"]').fill(value);
  const pass = "synthetic phrase 2026";
  await fill("passphrase", pass);
  await fill("repeat", pass);
  await button("Create vault");
  await button("Login");
  await fill("title", "Example");
  await fill("password", "sample-hidden");
  await fill("username", "robin");
  await button("Save entry");
  const row = page.locator("button.pv-row").first();
  await row.waitFor();
  assert.ok(
    !(await page.locator("main").innerText()).includes("sample-hidden"),
  );
  await row.click();
  await page.getByLabel("Bot", { exact: true }).selectOption("one");
  await button("Grant access");
  await button("Revoke");
  await button("Show saved password");
  await page.getByText("sample-hidden").waitFor();
  await button("Hide saved password");
  await gone("sample-hidden", pass);
  await fill("title", "Renamed");
  await button("Save entry");
  await page.getByRole("searchbox").fill("missing");
  await page.getByText("No matching entries.").waitFor();
  await page.getByRole("searchbox").fill("Renamed");
  await row.waitFor();
  for (const [appearance, width] of [
    ["light", 1000],
    ["dark", 390],
  ]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(
      (theme) => (document.documentElement.dataset.appearance = theme),
      appearance,
    );
    assert.ok(
      await page
        .locator(".personal-vault")
        .evaluate(
          (el) => el.clientWidth > 180 && el.scrollWidth <= el.clientWidth + 1,
        ),
    );
  }
  await row.click();
  await button("Delete…");
  await button("Delete entry");
  await page.getByLabel("Import file").setInputFiles({
    name: ".env",
    mimeType: "text/plain",
    buffer: Buffer.from("DEMO=sample-private"),
  });
  await button("Import selected");
  // The review names it as well, so wait for the list.
  await row.waitFor();
  await button("Lock now");
  await page.getByText("Your vault is locked").waitFor();
  await gone("sample-private", "DEMO", pass);
  await fill("passphrase", pass);
  await button("Unlock");
  await row.waitFor();

  // Showing a secret keeps the vault open for longer, and the page knows. It
  // used to close by its old time, together with what someone was typing.
  soon = 1500;
  await row.click();
  await fill("notes", "half a thought");
  await button("Show saved value");
  await page.getByText("sample-private").waitFor();
  await page.waitForTimeout(2000);
  assert.equal(
    await page.locator('[name="notes"]').inputValue(),
    "half a thought",
  );
  await button("Back to vault");

  // Locking doesn't wait for a change, and says that it may not have counted.
  slow = new Promise((ok) => (go = ok));
  await row.click();
  await fill("title", "Too late");
  await button("Save entry");
  await button("Lock now");
  await page.getByText("Posse was still busy when you locked").waitFor();
  go();
  slow = undefined;
  await fill("passphrase", pass);
  await button("Unlock");
  await row.waitFor();
  assert.ok(!(await page.locator("main").innerText()).includes("Too late"));

  // Two entries with one name are told apart the same way everywhere.
  const add = async (title, username) => {
    await button("Login");
    await fill("title", title);
    await fill("username", username);
    await fill("password", "sample-hidden");
    await button("Save entry");
    await row.waitFor();
  };
  await add("Twin", "robin-a");
  await add("Twin", "robin-b");
  const second = page.locator("button.pv-row", { hasText: "Twin (2)" });
  await second.click();
  await page.getByText("call this one “Twin (2)”").waitFor();

  // The passphrase once more, without losing what was typed.
  f.advance(130000);
  await fill("username", "half-typed");
  await page.getByLabel("Bot", { exact: true }).selectOption("one");
  await button("Grant access");
  await page.getByText("Enter your passphrase again").waitFor();
  assert.ok(!(await page.locator('[name="title"]').isVisible()));
  await fill("passphrase", "not the right one");
  await button("Continue");
  await page.getByText("That isn’t the passphrase.").waitFor();
  await fill("passphrase", pass);
  await button("Continue");
  await page.getByRole("button", { name: "Revoke", exact: true }).waitFor();
  assert.equal(
    await page.locator('[name="username"]').inputValue(),
    "half-typed",
  );
  await button("Back to vault");

  // What one bot may use, as Permissions shows it.
  const access = page.locator("#access");
  await page.evaluate(() => window.showAccess("one"));
  await access.getByText("Twin (2)").waitFor();
  assert.ok((await access.innerText()).includes("robin-b"));
  await access.getByRole("button", { name: "Revoke Twin (2)" }).click();
  await access.getByText("has no access to entries").waitFor();

  // The vault locks by itself while Permissions is open. Nobody touches the
  // window, and still no name from it stays there.
  await second.click();
  await page.getByLabel("Bot", { exact: true }).selectOption("one");
  await button("Grant access");
  await page
    .locator("main")
    .getByRole("button", { name: "Revoke", exact: true })
    .waitFor();
  f.advance(299000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await access.getByText("Twin (2)").waitFor();
  f.advance(2000);
  await access.getByText("The vault is locked").waitFor();
  assert.ok(!(await access.innerText()).includes("Twin"));
  await page.evaluate(() =>
    window.dispatchEvent(new Event("posse-vault-locked")),
  );
  await fill("passphrase", pass);
  await button("Unlock");
  await second.waitFor();

  // An import says what it leaves behind.
  await page.getByLabel("Import file").setInputFiles({
    name: "logins.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "name,url,username,password,OTPAuth\nMail,https://mail.test,robin,p-hidden,otpauth://x",
    ),
  });
  await page.getByText("“OTPAuth” isn’t imported").waitFor();
  await page.getByText("Move your two-factor codes").waitFor();
  await page.getByText("empty the Trash").waitFor();
  // The names have the room, not the box beside them.
  const picked = page.locator("label.pv-row").first();
  const wide = async (part) => (await picked.locator(part).boundingBox()).width;
  assert.ok((await wide("input")) < 40);
  assert.ok((await wide("span")) > 200);
  if (process.env.VAULT_SHOTS)
    await page.screenshot({ path: process.env.VAULT_SHOTS + "/import.png" });
  await button("Back to vault");

  // A backup, and back from it.
  await button("Make a backup…");
  await fill("before", pass);
  await button("Continue");
  const code = await page.locator("[data-code]").innerText();
  const saving = page.waitForEvent("download");
  await button("Save backup file");
  const saved = await saving;
  assert.equal(saved.suggestedFilename(), "Posse.posse-vault");
  const file = readFileSync(await saved.path());
  assert.ok(!file.includes("robin"));
  if (process.env.VAULT_SHOTS)
    await page.screenshot({ path: process.env.VAULT_SHOTS + "/backup.png" });
  await button("Back to vault");
  assert.ok(!(await page.locator("main").innerText()).includes(code));

  // Its file is damaged. Nothing is lost, and nothing is replaced unasked.
  await button("Lock now");
  const good = readFileSync(f.file);
  writeFileSync(f.file, good.subarray(0, good.length - 5));
  await fill("passphrase", pass);
  await button("Unlock");
  await page.getByText("The second copy opens with this passphrase").waitFor();
  await fill("passphrase", pass);
  await button("Open second copy");
  await second.waitFor();

  // Delivery failed. Until an acknowledgement, even focus can't put the
  // entries back on screen, though the controller is still unlocked.
  await second.click();
  await button("Show saved password");
  await page.getByText("sample-hidden").waitFor();
  const deliver = (generation, confirmed) =>
    page.evaluate(
      `(${readFileSync("src-tauri/src/vault-lock.js", "utf8")})(${generation}, ${confirmed})`,
    );
  await deliver(1, false);
  await deliver(2, false);
  await deliver(1, true);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
  });
  assert.equal(f.vault.state().locked, false);
  await page.locator("main").getByText("Waiting for Posse").waitFor();
  await access.getByText("Waiting for Posse").waitFor();
  for (const text of ["Twin", "sample-hidden", "robin-b"])
    assert.ok(!(await page.locator("body").innerText()).includes(text));
  f.vault.lock();
  await deliver(2, true);
  await deliver(2, false);
  await page.getByText("Your vault is locked").waitFor();
  assert.ok(!(await page.locator("body").innerText()).includes("Twin"));
  await access.getByText("The vault is locked").waitFor();

  // Nobody knows the passphrase anymore, and there is a backup.
  await button("Can’t open it?");
  await button("Set aside and start new");
  const other = "another synthetic phrase";
  await fill("passphrase", other);
  await fill("repeat", other);
  await button("Create vault");
  await page.getByText("get started").waitFor();
  // Another name, such as one from a second download or an email, is no
  // reason to refuse it.
  const choose = () =>
    page.getByLabel("Import file").setInputFiles({
      name: "Posse.posse-vault (1).txt",
      mimeType: "application/octet-stream",
      buffer: file,
    });
  await choose();
  await fill(
    "code",
    code.replace(/^./, (c) => (c === "7" ? "8" : "7")),
  );
  await button("Open backup");
  await page.getByText("This code doesn’t open this backup").waitFor();
  await fill("code", code);
  await button("Open backup");
  await page.getByText("Review import").waitFor();
  await button("Import selected");
  await second.waitFor();
  if (process.env.VAULT_SHOTS)
    await page.screenshot({
      path: process.env.VAULT_SHOTS + "/list.png",
      fullPage: true,
    });
  await gone(code, code.replaceAll("-", ""), pass, other, "sample-hidden");
  console.log("Vault panel passed");
} finally {
  await browser.close();
  f.close();
}
