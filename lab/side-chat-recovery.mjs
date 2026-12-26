// node --import tsx lab/side-chat.mjs --browser
// Mount the actual side panel. Intercept every request before it leaves Chromium.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { chromium } from "playwright";

export async function recovery(pool, thread, request) {
  const prior = randomUUID(),
    active = randomUUID();
  await pool.query(
    "INSERT INTO side_threads(id,conversation,name) VALUES($1,'main','Test')",
    [thread],
  );
  await pool.query(
    `INSERT INTO runs(id,conversation,prompt,status,side_id,created)
    VALUES ($1,'main','Earlier','done',$3,to_timestamp(1)),($2,'main','Current','running',$3,to_timestamp(2))`,
    [prior, active, thread],
  );
  await pool.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'text','Original'),($2,'text','Partial')",
    [prior, active],
  );
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
      import {flushSync} from "react-dom";
      import {createRoot} from "react-dom/client";
      import {SideChat} from "./ui/threads.tsx";
      const root=createRoot(document.body.appendChild(document.createElement("main")));
      window.show=({id, generation=1, disconnected=false})=>flushSync(()=>root.render(
        <SideChat key={id} scope="fixture." bot="main" side={{id,name:"Example"}}
          generation={generation} disconnected={disconnected} plan={false} close={()=>{}} select={()=>{}} />));
    `,
    },
    write: false,
    outdir: "out",
    loader: { ".woff2": "dataurl", ".svg": "dataurl" },
    bundle: true,
    jsx: "automatic",
    define: {
      "import.meta.glob": "fixtureGlob",
      __ANY_BOT_VERSION__: '"fixture"',
    },
    banner: { js: "const fixtureGlob=()=>({});" },
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 780 },
    });
    page.setDefaultTimeout(4000);
    const reads = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let fault;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.isNavigationRequest())
        return route.fulfill({
          contentType: "text/html",
          body: "<body></body>",
        });
      if (new URL(req.url()).pathname !== "/threads") return route.abort();
      const { thread: id, after } = req.postDataJSON();
      reads.push(after);
      const once = fault;
      fault = undefined;
      const result = await request(after, "main", id);
      if (once) return once(route, result);
      await route.fulfill({ status: result.status, json: result.body });
    });
    await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
    await page.goto("http://fixture.test/");
    // Older web views support AbortController but cannot combine signals.
    await page.evaluate(() => {
      Object.defineProperty(AbortSignal, "any", { value: undefined });
    });
    await page.addScriptTag({ content: outputFiles[0].text });
    const show = (opts = {}) =>
      page.evaluate((props) => window.show(props), { id: thread, ...opts });
    const tick = (ms) => page.clock.runFor(ms);
    const visible = (text) => page.getByText(text, { exact: true }).waitFor();
    const alert = page.getByRole("alert");
    const turns = page.locator(".side-turn");
    await show();
    await visible("Original");
    fault = (route) => route.abort();
    await tick(500);
    await alert.waitFor();
    assert.deepEqual(reads, [undefined, active]);
    await pool.query("UPDATE events SET value='Corrected' WHERE run=$1", [
      prior,
    ]);
    await tick(2000);
    await alert.waitFor({ state: "detached" });
    assert.equal(
      reads.at(-1),
      undefined,
      "recheck history after a dropped poll",
    );
    await visible("Corrected");
    assert.equal(await turns.count(), 2);

    // A stalled poll must time out, then retry with a fresh signal and history.
    const stalled = Promise.withResolvers();
    const waiting = page.waitForRequest("**/threads?*");
    fault = async (route, result) => {
      await stalled.promise;
      await route.fulfill({ json: result.body });
    };
    await tick(500);
    await waiting;
    await tick(19999);
    assert.equal(await alert.count(), 0);
    await tick(1);
    await alert.waitFor();
    await tick(2000);
    await alert.waitFor({ state: "detached" });
    assert.deepEqual(reads.slice(-2), [active, undefined]);
    stalled.resolve();

    fault = (route) => route.fulfill({ status: 403, json: {} });
    await tick(500);
    await alert.waitFor();
    assert.equal(await turns.count(), 0, "remove replies on access loss");
    const denied = reads.length;
    await tick(3000);
    assert.equal(reads.length, denied);
    await show({ disconnected: true });
    await tick(50);
    await show();
    await visible("Corrected");

    // A reply already in flight cannot restore a previous generation.
    const held = Promise.withResolvers();
    const pending = page.waitForRequest("**/threads?*");
    fault = async (route, result) => {
      await held.promise;
      await route.fulfill({ json: result.body });
    };
    await tick(500);
    await pending;
    await tick(2000);
    assert.equal(reads.length, denied + 2, "one read in flight");
    await pool.query("UPDATE runs SET prompt='Changed' WHERE id=$1", [prior]);
    await pool.query("UPDATE events SET value='Resumed' WHERE run=$1", [
      active,
    ]);
    await show({ generation: 2 });
    await visible("Resumed");
    await visible("Changed");
    held.resolve();
    await tick(100);
    assert.equal(await turns.count(), 2);
    assert.equal(await page.getByText("Partial").count(), 0);
    await pool.query("DELETE FROM runs WHERE id=$1", [prior]);
    await pool.query("UPDATE runs SET status='done' WHERE id=$1", [active]);
    await pool.query("UPDATE events SET value='Complete' WHERE run=$1", [
      active,
    ]);
    await tick(500);
    await visible("Complete");
    assert.equal(
      await turns.count(),
      1,
      "revalidate earlier turns at completion",
    );
    const finished = reads.length;
    await tick(3000);
    assert.equal(reads.length, finished, "no idle polling");

    await pool.query("UPDATE events SET value='Revised' WHERE run=$1", [
      active,
    ]);
    await show({ generation: 2, disconnected: true });
    await tick(100);
    await show({ generation: 2 });
    await visible("Revised");
    await pool.query("UPDATE runs SET status='running' WHERE id=$1", [active]);
    await show({ generation: 3 });
    await visible("Thinking");
    await pool.query("DELETE FROM side_threads WHERE id=$1", [thread]);
    await tick(500);
    await turns.waitFor({ state: "detached" });
    assert.equal(reads.at(-1), active);
    assert.deepEqual(errors, []);
    console.log("Side chat browser recovery passed");
  } finally {
    await browser.close();
  }
}
