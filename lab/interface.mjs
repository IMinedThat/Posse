// Run with node lab/interface.mjs. No port, controller or device is needed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

const dir = mkdtempSync(tmpdir() + "/interface-");
let browser, page;
const button = (name) => page.getByRole("button", { name, exact: true });
const label = (name) => page.getByLabel(name, { exact: true });
const show = (name, props) =>
  page.evaluate(([name, props]) => window.show(name, props), [name, props]);
const hold = (op) => page.evaluate((op) => window.hold(op), op);
const release = (status) =>
  page.evaluate((status) => window.release(status), status);
const requested = (op) =>
  page.waitForFunction((op) => requests.includes(op), op);
const frame = () =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
async function check(name, run, live = false) {
  page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(2500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/^https?:/, (route) => route.abort());
  try {
    await page.goto(
      pathToFileURL(dir + (live ? "/live.html" : "/index.html")).href,
    );
    await run();
    assert.deepEqual(errors, []);
    console.log("ok", name);
  } catch (e) {
    console.error(name, errors, e.message);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}

try {
  await build({
    configFile: false,
    publicDir: false,
    logLevel: "error",
    plugins: [
      {
        name: "isolated-composer",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/ui/main.tsx")) return;
          return (
            code
              .slice(0, code.lastIndexOf("createRoot("))
              .replaceAll("useChat(", "window.chat(") +
            "\nexport { Workspace };"
          );
        },
      },
    ],
    build: {
      outDir: dir,
      cssCodeSplit: false,
      rollupOptions: {
        input: "lab/interface-page.jsx",
        output: {
          format: "iife",
          entryFileNames: "page.js",
          assetFileNames: "page[extname]",
        },
      },
    },
  });
  for (const live of [false, true])
    writeFileSync(
      dir + (live ? "/live.html" : "/index.html"),
      `<!doctype html><meta charset="utf-8">${live ? '<meta name="local-controller" content="3">' : ""}
      <link rel="stylesheet" href="page.css"><body><div id="root"></div><div data-live id="slot"></div><script src="page.js"></script>`,
    );
  browser = await chromium.launch();

  await check("details width and keyboard direction", async () => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await show("divider");
    const bar = page.locator('[aria-label="Details width"]');
    await bar.evaluate(
      (el) =>
        (el.style.cssText =
          "position:fixed;left:877px;width:6px;display:block"),
    );
    const width = () => page.evaluate(() => localStorage["anybot.right-width"]);
    await bar.press("ArrowLeft");
    assert.equal(await width(), "332");
    await bar.press("ArrowRight");
    assert.equal(await width(), "308");
    await bar.press("Home");
    assert.equal(await width(), "0");
  });
  await check("device refresh after write, failure and reopen", async () => {
    await page.evaluate(() => {
      const interval = window.setInterval;
      window.setInterval = (fn, delay) => {
        if (delay === 10000) {
          window.poll = fn;
          return;
        }
        return interval(fn, delay);
      };
    });
    await show("devices");
    const toggle = page.locator("summary");
    await toggle.click();
    await requested("list");
    const create = button("Create pairing code");
    await create.click();
    await frame();
    const calls = () => page.evaluate(() => requests.splice(0));
    assert.deepEqual(await calls(), ["list", "invite", "list"]);
    await page.evaluate(() => {
      poll();
      window.refuse = true;
    });
    await create.click();
    await frame();
    assert.deepEqual(await calls(), ["list", "invite", "list"]);
    await toggle.click();
    await frame();
    await toggle.click();
    await frame();
    assert.deepEqual(await calls(), ["list"]);
  });
  await check("voice service retries", async () => {
    await hold("disconnect");
    await show("accounts");
    await button("Remove key").click();
    await release(500);
    const error = page.getByText(/Couldn’t remove the key/);
    await error.waitFor();
    await button("Remove key").click();
    await page.getByText(/Reads replies aloud/).waitFor();
    assert.equal(await error.count(), 0);
  });
  await check("reopened reply details", async () => {
    await hold("answerInfo");
    await hold("answerInfo");
    await show("info");
    const panel = page.locator("#answer-one");
    await panel.evaluate((el) => el.showPopover());
    await requested("answerInfo");
    await panel.evaluate((el) => el.hidePopover());
    await frame();
    await panel.evaluate((el) => el.showPopover());
    await page.waitForFunction(() => requests.length === 2);
    await release(500);
    await frame();
    assert.match(await panel.innerText(), /Loading/);
    await release(500);
    await page.getByText(/details unavailable/).waitFor();
  });
  await check("search errors follow the current query", async () => {
    await show("documents");
    const search = label("Find attachment");
    await search.waitFor();
    await hold("list");
    await search.fill("old");
    await search.fill("current");
    await release(500);
    await frame();
    const error = page.getByText(/load originals/);
    assert.equal(await error.count(), 0);
    await hold("list");
    await search.fill("failed");
    await release(500);
    await error.waitFor();
    await button("notes.txt").click();
    await hold("get");
    await button("Download original").click();
    await release(500);
    const download = page.getByText(/download the original/);
    await download.waitFor();
    await search.fill("retry");
    await frame();
    assert.equal(await error.count(), 0);
    assert.ok(await download.isVisible());
  });
  await check("sent pictures load once near the chat pane", async () => {
    const files = Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      name: i > 0 && i < 4 ? `notes-${i}.txt` : `photo-${i}.png`,
    }));
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 340;
      window.picture = canvas.toDataURL().split(",")[1];
    });
    const gets = () => page.evaluate(() => requests.length);
    const pane = page.locator("article");
    const photo = (n) => pane.locator(`img[alt="photo-${n}.png"]`);
    await hold("get");
    await show("sent", { files });
    await requested("get");
    const first = pane.locator(".sent-files").first();
    const before = await first.boundingBox();
    assert.equal(await first.textContent(), "");
    await pane.getByText("notes-1.txt").waitFor();
    await release();
    await photo(0).evaluate((img) => img.decode());
    assert.ok(Math.abs((await first.boundingBox()).height - before.height) < 3);
    assert.equal(await gets(), 1);
    const url = await photo(0).getAttribute("src");
    await pane.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await photo(59).evaluate((img) => img.decode());
    const fetched = await gets();
    assert.ok(fetched < 12);
    await pane.evaluate((el) => (el.scrollTop = 0));
    await frame();
    assert.equal(await photo(0).getAttribute("src"), url);
    assert.equal(await gets(), fetched);
    await hold("get");
    await show("sent", { files, bot: "other" });
    await page.waitForFunction((n) => requests.length > n, fetched);
    await release(403);
    await frame();
    assert.equal(await photo(0).count(), 0);
    await pane.getByRole("img", { name: "photo-0.png" }).waitFor();
  });
  await check("next revision comment", async () => {
    await show("documents");
    await button("notes.txt").click();
    const comment = label("Version comment");
    await comment.fill("first");
    await hold("edit");
    await button("Save version").click();
    await comment.fill("second");
    await release();
    await frame();
    assert.equal(await comment.inputValue(), "second");
  });
  await check("fact controls wait for Remember", async () => {
    await show("facts");
    await label("New fact").fill("Short updates");
    await hold("remember");
    await button("Remember fact").click();
    for (const field of [
      label("New fact"),
      page.getByLabel(/Archive after/),
      label("Bay"),
    ])
      assert.ok(await field.isDisabled());
    await release(500);
    await frame();
    assert.equal(await label("New fact").inputValue(), "Short updates");
    assert.ok(await label("New fact").isEnabled());
  });
  await check("saved identity reflects trimming", async () => {
    await show("identity");
    await label("Name").fill("Lake ");
    await page
      .getByRole("textbox", { name: "Instructions" })
      .fill("  Keep it short. ");
    await button("Save changes").click();
    await frame();
    assert.equal(await label("Name").inputValue(), "Lake");
    assert.equal(
      await page.getByRole("textbox", { name: "Instructions" }).inputValue(),
      "Keep it short.",
    );
    assert.equal(await button("Save changes").count(), 0);
  });
  await check("clipboard fallback", async () => {
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined });
    });
    await show("client");
    await page.locator("summary").click();
    await label("App name").fill("Example");
    await button("Create access key").click();
    await button("Copy key").click();
    await page.getByText(/Select the key to copy/).waitFor();
  });
  await check("dashboard does not consume a project key", async () => {
    await show("apps");
    await page.getByText("Use a project key instead").click();
    await hold("dashboard");
    await button("Open Composio dashboard").click();
    const key = label("Project key");
    await key.fill("sample");
    await release();
    await frame();
    assert.equal(await key.inputValue(), "sample");
    await hold("key");
    await button("Check and save key").click();
    assert.ok(await key.isDisabled());
    await release(500);
    await frame();
    assert.equal(await key.inputValue(), "");
  });
  await check("pending skill save", async () => {
    await show("skills");
    await button("New skill").click();
    await label("Name").fill("Review");
    await page.getByRole("textbox", { name: "Steps" }).fill("Read the notes.");
    await hold("save");
    await button("Save skill").click();
    await requested("save");
    await page.keyboard.press("Escape");
    await frame();
    assert.equal(await label("Name").count(), 1);
    for (const field of [
      label("Name"),
      page.getByRole("textbox", { name: "Steps" }),
      page.locator('[type="file"]'),
    ])
      assert.ok(await field.isDisabled());
    await release(500);
    await frame();
    assert.ok(await label("Name").isEnabled());
  });
  await check("keyboard retry after rule lookup fails", async () => {
    await hold("mailRules");
    await show("rules");
    await button("Email rules").press("ArrowDown");
    await requested("mailRules");
    await release(500);
    const retry = button("Try again");
    await retry.waitFor();
    await page.keyboard.press("End");
    assert.ok(await retry.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Enter");
    await page.getByRole("menuitemradio").first().waitFor();
    assert.ok(
      await page
        .getByRole("menuitemradio")
        .first()
        .evaluate((el) => el === document.activeElement),
    );
  });
  await check("pasted private-use characters", async () => {
    const place = await page.evaluate(() => {
      const root = document.createElement("div");
      root.innerHTML = "<div>\ue000\ue001\ue000</div><div>after</div>";
      const range = document.createRange();
      range.setStart(root.firstChild.firstChild, 3);
      range.setEnd(root.lastChild.firstChild, 4);
      return placeIn(root, range);
    });
    assert.deepEqual(place, {
      from: { line: 0, column: 3 },
      to: { line: 1, column: 4 },
    });
  });
  await check("find clears only its own selection", async () => {
    assert.deepEqual(
      await page.evaluate(() => {
        delete CSS.highlights;
        const text = document.body.appendChild(document.createTextNode("abc"));
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, 1);
        paint([range], range);
        const before = String(getSelection());
        paint([]);
        const after = String(getSelection());
        paint([range], range);
        getSelection().setBaseAndExtent(text, 1, text, 3);
        paint([]);
        return [before, after, String(getSelection())];
      }),
      ["a", "", "bc"],
    );
  });
  await check("quote fits the remaining draft", async () => {
    await show("computer", { remaining: 6 });
    await button("Preview selected text").click();
    const add = button("Add to draft");
    await add.waitFor();
    assert.ok(await add.isEnabled());
    await label("Selected text").fill("a\nb");
    await show("computer", { remaining: 9 });
    await frame();
    assert.ok(await add.isDisabled());
    await show("computer", { remaining: 10 });
    await add.click();
    assert.equal(await page.evaluate(() => window.quote), "\n> a\n> b\n\n");
  });
  const start = async () => {
    await hold("start");
    await show("call");
    await requested("start");
  };
  await check("microphone waits for call start", async () => {
    await start();
    await page.evaluate(() => speak(true));
    assert.ok(!(await page.evaluate(() => requests.includes("voice"))));
    await release(201);
    await button("Mute").waitFor();
    await page.evaluate(() => speak(true));
    await requested("say");
  });
  await check("interrupt cursor", async () => {
    await start();
    await release(201);
    await button("Mute").waitFor();
    const cursor = () =>
      button("Interrupt").evaluate((el) => getComputedStyle(el).cursor);
    assert.equal(await cursor(), "default");
    await page.evaluate(() => speak(true));
    await requested("say");
    await frame();
    assert.equal(await cursor(), "pointer");
  });
  await check("one reconnect, muted until unmuted", async () => {
    await start();
    await release(201);
    await button("Mute").click();
    await page.evaluate(() => {
      const pending = Promise.withResolvers();
      window.opening = pending.promise;
      window.resume = pending.resolve;
      tracks[0].onended();
    });
    await button("Reconnect microphone").evaluate((el) => {
      el.click();
      el.click();
    });
    assert.equal(await page.evaluate(() => tracks.length), 2);
    await page.evaluate(() => resume());
    await button("Unmute").waitFor();
    await page.evaluate(() => speak(true));
    assert.ok(!(await page.evaluate(() => requests.includes("voice"))));
    await show("none");
    await frame();
    assert.ok(await page.evaluate(() => tracks.every((t) => t.stopped)));
  });
  await check("stop drains slow voice typing", async () => {
    await show("voice");
    await hold("voice");
    await button("Record").click();
    await page.evaluate(() => speak());
    await button("Record").click();
    await requested("voice");
    await page.evaluate(() => speak(true));
    await page.waitForTimeout(1000);
    await release();
    await button("Recordhello").waitFor();
    assert.equal(
      await page.evaluate(() => requests.filter((op) => op === "voice").length),
      1,
    );
    assert.ok(await page.evaluate(() => tracks[0].stopped));
  });
  await check("changing bot abandons pending voice typing", async () => {
    await show("voice");
    await hold("voice");
    await button("Record").click();
    await page.evaluate(() => speak(true));
    await requested("voice");
    await button("Record").click();
    await show("voice", { owner: "other" });
    await frame();
    await release();
    await frame();
    assert.equal(await button("Record").getAttribute("aria-pressed"), "false");
    assert.equal(await page.evaluate(() => tracks.length), 1);
  });
  await check("demo Add sheet", async () => {
    await show("composer");
    await label("Add").click();
    await frame();
    assert.equal(await button("Attach files").count(), 0);
  });
  await check(
    "chat identity follows the bot",
    async () => {
      const key = () => page.locator("[data-chat]").getAttribute("data-chat");
      await show("composer", { ids: ["main", "scout"] });
      const first = await key();
      await show("composer", { ids: ["scout", "main"] });
      await frame();
      assert.equal(await key(), first);
      await show("composer", { ids: ["scout"] });
      await frame();
      assert.notEqual(await key(), first);
    },
    true,
  );
  await check(
    "long snooze wakes at the deadline",
    async () => {
      await page.evaluate(() => {
        const schedule = window.setTimeout;
        let now = Date.now();
        Date.now = () => now;
        window.setTimeout = (fn, delay, ...args) => {
          if (delay === 2147483647 || delay === 50000) {
            window.advance = () => {
              now += delay;
              window.advance = null;
              fn();
            };
            return;
          }
          return schedule(fn, delay, ...args);
        };
        show("composer", { until: now + 2147483647 + 50000 });
      });
      await page.waitForFunction(() => window.advance);
      await page.evaluate(() => advance());
      await frame();
      assert.equal(
        await page.locator("[data-muted]").getAttribute("data-muted"),
        "true",
      );
      await page.waitForFunction(() => window.advance);
      await page.evaluate(() => advance());
      await page.locator("[data-muted=false]").waitFor();
    },
    true,
  );
  await check(
    "computer request with files stays in chat",
    async () => {
      await show("composer");
      await label("Add").click();
      await button("Attach files").waitFor();
      await page.locator("input[type=file]").setInputFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("text"),
      });
      await requested("upload");
      await label("Message River").fill("Open the browser");
      await page.locator(".composer").evaluate((form) => form.requestSubmit());
      await frame();
      assert.deepEqual(
        await page.evaluate(() => posts.map((p) => [p[2], p[6]])),
        [["Open the browser", ["doc"]]],
      );
    },
    true,
  );
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
