// Portless, synthetic responses only. Run with node lab/computer-window.mjs.
import { build } from "esbuild";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const { outputFiles } = await build({
  stdin: {
    contents: `
import {createRoot} from "react-dom/client";
import {Computer} from "./ui/computer.tsx";
import {Devices} from "./ui/routines.tsx";
createRoot(document.querySelector("main")).render(<><Computer conversation="main" startShared={false} remaining={1000}/><Devices bot="main"/></>);
`,
    loader: "tsx",
    resolveDir: process.cwd(),
  },
  bundle: true,
  jsx: "automatic",
  write: false,
  outdir: "fixture",
  tsconfig: "tsconfig.json",
  banner: { js: "const fakeGlob=()=>({});" },
  define: { "import.meta.glob": "fakeGlob", __ANY_BOT_VERSION__: '"test"' },
});
const browser = await chromium.launch();
try {
  for (const theme of ["dark", "light"]) {
    const page = await browser.newPage({
      viewport: { width: 360, height: 800 },
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let mode = "view",
      generation = 1,
      erased = false;
    let devices = [
      {
        id: "abcdef",
        name: "Phone",
        paired: true,
        send: true,
        files: false,
        expires: new Date().toISOString(),
      },
    ];
    await page.route("**/*", (route) => {
      const req = route.request();
      if (req.url() === "https://fixture.invalid/")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><main></main>",
        });
      assert(req.url().startsWith("https://fixture.invalid/"));
      const { op, request, care, typed } = req.postDataJSON();
      const reply = (json) => route.fulfill({ json });
      if (op === "devices") {
        const { op, name, what, on } = request;
        if (op === "rename") devices[0].name = name;
        if (op === "allow") devices[0][what] = on;
        if (op === "revoke") devices = [];
        return reply({ devices });
      }
      if (op === "targets") return reply({ maintenance: true, local: true });
      if (op === "care")
        return reply({
          exists: true,
          snapshots: [],
          about: { free: 1000, system: "Linux fixture" },
        });
      if (op === "careAsk")
        return reply({
          ticket: "single",
          word: care === "erase" ? "ERASE" : undefined,
        });
      if (op === "careDo") {
        assert.equal(typed, "ERASE");
        erased = true;
        mode = "off";
        generation++;
      }
      if (op === "take") {
        mode = "manual";
        generation++;
      }
      if (op === "resume") {
        mode = "view";
        generation++;
      }
      if (op === "leave") {
        mode = "paused";
        generation++;
      }
      return reply({
        generation: String(generation),
        mode,
        value: op === "take" ? "token" : "aQ==",
      });
    });
    await page.goto("https://fixture.invalid/");
    await page.evaluate(
      (t) => (document.documentElement.dataset.appearance = t),
      theme,
    );
    await page.addStyleTag({ path: "ui/style.css" });
    for (const file of outputFiles)
      if (file.path.endsWith(".css"))
        await page.addStyleTag({ content: file.text });
    for (const file of outputFiles)
      if (file.path.endsWith(".js"))
        await page.addScriptTag({ content: file.text });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Take control");
    await click("Leave paused");
    await click("Reclaim control");
    await click("Return control");
    await page.getByText("Linux desktop & snapshots", { exact: true }).click();
    await click("Erase profile…");
    const erase = page.getByRole("button", {
      name: "Erase profile",
      exact: true,
    });
    assert(await erase.isDisabled());
    await page.getByLabel("Type ERASE to confirm").fill("ERASE");
    await click("Cancel");
    assert(!erased);
    await click("Erase profile…");
    assert(await erase.isDisabled());
    await page.getByLabel("Type ERASE to confirm").fill("ERASE");
    await erase.click();
    await page.getByText("Start desktop", { exact: true }).waitFor();
    assert(erased);
    await page.getByText("Paired devices", { exact: true }).click();
    await click("Rename");
    await page.getByLabel("Device name", { exact: true }).fill("Tablet");
    await click("Save name");
    await page.getByText("Tablet · abcdef").waitFor();
    await page
      .getByRole("group", { name: "Tablet abcdef" })
      .getByLabel("Send messages")
      .click();
    await page
      .locator(".care-box[role=group] input:not(:checked)")
      .first()
      .waitFor();
    await page
      .locator(".care-box[role=group] input:checked")
      .waitFor({ state: "detached" });
    assert.equal(devices[0].send, false);
    await click("Revoke device…");
    await click("Keep access");
    assert.equal(devices.length, 1);
    await click("Revoke device…");
    await click("Confirm revoke");
    await page.getByText("No paired devices or open invitations.").waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Hidden computer and device controls passed in both themes");
} finally {
  await browser.close();
}
