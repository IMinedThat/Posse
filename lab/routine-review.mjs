// Bundle the real cards in memory. All HTTP is intercepted.
import { build } from "esbuild";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
import {createRoot} from "react-dom/client";
import {ManageSchedule,ScheduleNote} from "./ui/schedule-chat.tsx";
import {Editor,Activity} from "./ui/routines.tsx";
import "./ui/style.css";
import "./ui/desktop.css";
const root=createRoot(document.querySelector("#root"));
window.show=(source)=>root.render(source==="receipt"?<ScheduleNote text="Shop updated" detail={JSON.stringify({id:"one",op:"merged",name:"Shop"})} conversation="main" view={()=>window.viewed=true} undone={()=>{}}/>:source==="editor"?<Editor bot="main" initialPrompt="" close={()=>{}}/>:source==="activity"?<Activity latest="" bot="main" jump={t=>window.jumped=t.id} reveal={()=>{}} edit={()=>{}}/>:<ManageSchedule key={source} bot="main" source={source} close={done=>window.result=done}/>);
`,
  },
  write: false,
  bundle: true,
  outdir: "out",
  jsx: "automatic",
  tsconfig: "tsconfig.json",
  define: {
    "import.meta.glob": "fixtureGlob",
    __ANY_BOT_VERSION__: '"fixture"',
  },
  loader: { ".woff2": "dataurl", ".svg": "dataurl" },
});
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ["dark", "light"]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 820 },
    });
    page.setDefaultTimeout(3000);
    const errors = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const routines = ["Sales", "Stock"].map((name, i) => ({
      name,
      id: "id" + i,
      revision: "v" + i,
      prompt: "Check " + name,
      enabled: true,
      daily: true,
      zone: "UTC",
      wall: "2099-01-01T10:00",
    }));
    await page.route("**/*", (route) => {
      const req = route.request();
      if (req.isNavigationRequest())
        return route.fulfill({
          contentType: "text/html",
          body:
            '<html data-appearance="' +
            theme +
            '"><body data-live><div id="root"></div><div tabindex="-1" id="turn-job"></div></body></html>',
        });
      if (!req.url().includes("/routines?"))
        return route.fulfill({ json: { items: [], more: false } });
      const input = req.postDataJSON();
      if (input.op === "list")
        return route.fulfill({
          json: {
            routines,
            sources: [{ kind: "webhook", binding: "signed" }],
            notices: [],
          },
        });
      if (input.op === "history")
        return route.fulfill({
          json: {
            history: [
              {
                status: "done",
                origin: "webhook",
                run: "job",
                at: "2026-01-01",
              },
            ],
          },
        });
      writes.push(input);
      return route.fulfill({ json: { run: "receipt" } });
    });
    await page.goto("https://fixture.invalid/");
    for (const file of outputFiles)
      if (file.path.endsWith(".js"))
        await page.addScriptTag({
          content: "const fixtureGlob=()=>({});" + file.text,
        });
      else if (file.path.endsWith(".css"))
        await page.addStyleTag({ content: file.text });
    assert.deepEqual(errors, []);
    const show = (s) => page.evaluate((s) => window.show(s), s);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = async (name) => {
      await button(name).click();
      await page.waitForFunction(() => window.result?.run === "receipt");
      await page.evaluate(() => (window.result = null));
    };
    await show("Merge routines Sales and Stock into Shop");
    await button("Confirm merge").waitFor();
    assert.equal(writes.length, 0);
    assert.equal(
      await page.getByLabel("Name", { exact: true }).inputValue(),
      "Shop",
    );
    await click("Confirm merge");
    assert.equal(writes[0].parts.length, 2);
    await show("Edit routine Stock to list low inventory");
    await click("Confirm edit");
    assert.equal(writes[1].prompt, "list low inventory");
    await show("Pause routine Sales");
    await click("Confirm pause");
    assert.equal(writes[2].op, "pause");
    await show(
      "When a webhook with “refund” arrives, summarize it. If nothing arrives by 5 pm, check the shop.",
    );
    await button("Confirm routine").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await click("Confirm routine");
    assert.deepEqual(writes[3].condition.words, ["refund"]);
    assert.equal(writes[3].fallback, true);
    await show("receipt");
    await page.getByText("Run history").click();
    await page.getByRole("button", { name: /webhook · done/ }).click();
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "turn-job",
    );
    await show("editor");
    await page
      .getByRole("combobox", { name: /^Start/ })
      .selectOption("webhook");
    await page.getByText("Run on a schedule", { exact: false }).click();
    await page.getByLabel(/Next fallback/).waitFor();
    await show("activity");
    await page.getByText("Run history").first().click();
    await page.getByRole("button", { name: /webhook · done/ }).click();
    assert.equal(await page.evaluate(() => window.jumped), "job");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      theme +
        " previews, confirmation, editor, receipts and run history passed",
    );
  }
} finally {
  await browser.close();
}
