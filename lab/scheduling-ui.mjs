// node lab/scheduling-ui.mjs · render only the scheduling controls.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { Activity, Editor } from "./ui/routines.tsx";
      import "./ui/style.css";
      import "./ui/desktop.css";
      const item = { id:"plants", revision:"v1", enabled:true, daily:true, name:"Plants",
        prompt:"Water plants", zone:"UTC", wall:"2027-01-06T09:00" };
      window.fetch = async (path, {body}) => {
        const input = JSON.parse(body);
        if(path.startsWith("/routines?") && input.op === "list") return Response.json({ routines: [], notices: [
          {run:"old", name:"Plants", status:"done", created:"2027-01-01"}
        ] });
        if(input.op === "calendarOn" || input.op === "calendarOff")
          return new Promise(resolve => window.finish = revision => {
            delete window.finish;
            resolve(Response.json({revision, token:input.op === "calendarOn" ? "example" : undefined}));
          });
        if(input.op === "save") window.saved = input;
        return Response.json({items:[], more:false});
      };
      createRoot(document.querySelector("#root")).render(location.hash === "#activity"
        ? <Activity bot="main" latest="" reveal={()=>window.revealed=true}
            jump={task=>window.task=task} edit={()=>{}}/>
        : <Editor bot="main" initialPrompt="Water plants" close={()=>{}}
            item={location.hash === "#saved" ? item : undefined}/>);
    `,
  },
  tsconfig: "tsconfig.json",
  write: false,
  bundle: true,
  outdir: "out",
  jsx: "automatic",
  define: {
    "import.meta.glob": "fixtureGlob",
    __ANY_BOT_VERSION__: '"fixture"',
  },
  loader: { ".woff2": "dataurl", ".svg": "dataurl" },
});
const browser = await chromium.launch({ headless: true });
after(() => browser.close());
async function render(t, mode = "new") {
  const page = await browser.newPage({
    timezoneId: "UTC",
    viewport: { width: 390, height: 820 },
  });
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.clock.setFixedTime(new Date("2027-01-05T23:15:00Z"));
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<body data-live><div id="root"></div></body>',
    }),
  );
  await page.goto("https://fixture.invalid/#" + mode);
  for (const file of outputFiles)
    if (file.path.endsWith(".js"))
      await page.addScriptTag({
        content: "const fixtureGlob=()=>({});" + file.text,
      });
    else if (file.path.endsWith(".css"))
      await page.addStyleTag({ content: file.text });
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function save(page) {
  await button(page, "Save").click();
  await page.waitForFunction(() => window.saved);
  return page.evaluate(() => window.saved);
}

test("an older notification opens its run without a mounted turn", async (t) => {
  const page = await render(t, "activity");
  await page.getByRole("button", { name: /Reply ready/ }).press("Enter");
  assert.deepEqual(await page.evaluate(() => [window.revealed, window.task]), [
    true,
    { conversation: "main", id: "old" },
  ]);
});
test("calendar responses keep edits made while sharing or revoking", async (t) => {
  const page = await render(t, "saved");
  await page.getByText("Calendar link", { exact: true }).click();
  const name = page.getByLabel("Name", { exact: true });
  for (const [action, revision] of [
    ["Create calendar link", "v2"],
    ["Revoke link", "v3"],
  ]) {
    await button(page, action).click();
    await page.waitForFunction(() => !!window.finish);
    await name.fill("Edited " + revision);
    await page.evaluate((v) => window.finish(v), revision);
    await page.locator("button.white:enabled").waitFor();
    assert.equal(await name.inputValue(), "Edited " + revision);
  }
  const saved = await save(page);
  assert.equal(saved.revision, "v3");
  assert.equal(saved.published, false);
});
for (const [label, wall, daily] of [
  ["Daily at 8", "2027-01-07T08:00", true],
  ["Tomorrow at 9", "2027-01-07T09:00", false],
  ["In an hour", "2027-01-06T09:15", false],
])
  test(
    label + " uses the selected zone and replaces an interval",
    async (t) => {
      const page = await render(t);
      await page.getByLabel("Name", { exact: true }).fill("Plants");
      await page.getByLabel("Repeat").selectOption("interval");
      await page.getByText("Run options").click();
      await page.getByLabel("Time zone").fill("Asia/Tokyo");
      await page.getByLabel("Through").fill("2027-02-01");
      await page.getByLabel(/Only when there are new/).check();
      await button(page, label).press("Enter");
      const saved = await save(page);
      assert.deepEqual(
        [saved.wall, saved.minutes, saved.daily],
        [wall, null, daily],
      );
      assert.equal(saved.until_day, daily ? "2027-02-01" : null);
      assert.equal(saved.changes_only, daily);
    },
  );
test("presets leave the draft intact until the time zone is valid", async (t) => {
  const page = await render(t);
  await page.getByText("Run options").click();
  await page.getByLabel("Time zone").fill("Asia/");
  await button(page, "Daily at 8").click();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByLabel("Next run").inputValue(), "");
  await page.getByLabel("Time zone").fill("Asia/Kolkata");
  await button(page, "Daily at 8").click();
  assert.equal(
    await page.getByLabel("Next run").inputValue(),
    "2027-01-06T08:00",
  );
  assert.equal(await page.getByRole("alert").count(), 0);
});
test("once clears a hidden end date", async (t) => {
  const page = await render(t, "saved");
  await page.getByText("Run options").click();
  await page.getByLabel("Through").fill("2027-01-07");
  await page.getByLabel("Repeat").selectOption("once");
  await page.getByLabel("Next run").fill("2027-02-01T10:00");
  assert.equal((await save(page)).until_day, null);
});
test("only saved routines accept skip dates", async (t) => {
  const page = await render(t);
  await button(page, "Daily at 8").click();
  assert.equal(await page.getByLabel("Skip a later date").count(), 0);
  await page.getByText(/save.*skip dates/i).waitFor();
  const saved = await render(t, "saved");
  await saved.getByText(/Skip dates/).click();
  await saved.getByLabel("Skip a later date").fill("2027-01-07");
  assert.deepEqual((await save(saved)).exceptions, ["2027-01-07"]);
});
