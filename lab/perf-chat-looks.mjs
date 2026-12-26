// Run after a production build with node --import tsx lab/perf-chat-looks.mjs.
// Use --baseline to measure a build from before batching. Times run from
// the first appearance open to the last transaction completion, excluding seed writes.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

function observe() {
  const log = (window.looksLog = { opens: 0, modes: [], keys: [], done: 0 });
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, ...args) {
    if (name === "anybot-appearance") {
      log.opens++;
      log.start ??= performance.now();
    }
    return open.call(this, name, ...args);
  };
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    if (this.name === "anybot-appearance") {
      log.modes.push(tx.mode);
      if (log.hold && tx.mode === "readonly") {
        log.hold = false;
        tx.addEventListener(
          "complete",
          (event) => {
            event.stopImmediatePropagation();
            log.resume = () => {
              tx.dispatchEvent(new Event("complete"));
            };
          },
          { once: true },
        );
      }
      tx.addEventListener("complete", () => {
        log.done++;
        log.ms = performance.now() - log.start;
      });
    }
    return tx;
  };
  for (const method of [
    "get",
    "getAll",
    "getAllKeys",
    "openCursor",
    "openKeyCursor",
  ]) {
    const original = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      if (this.name === "looks")
        log.keys.push(method === "get" ? args[0] : method);
      return original.apply(this, args);
    };
  }
}

function prepare(keys) {
  return new Promise((resolve, reject) => {
    const name = "anybot-appearance";
    if (!keys) {
      const drop = indexedDB.deleteDatabase(name);
      drop.onsuccess = () => resolve();
      drop.onerror = () => reject(drop.error);
      return;
    }
    const db = indexedDB.open(name, 1);
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const tx = db.result.transaction("looks", "readwrite");
      const store = tx.objectStore("looks");
      for (const key of keys) store.put({ color: "#22665d" }, key);
      store.put({ color: "#914a36" }, "other.main");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      db.result.close();
    };
  });
}

async function checkUpdates(page) {
  // Delay delivery of a roster read until after a save has committed.
  await page.evaluate(() => {
    window.looksLog.keys = [];
    window.looksLog.hold = true;
    window.mock.roster.bots.pop();
    window.mock.roster.revision++;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => window.looksLog.resume);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.locator(".chief").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Chat appearance" }).click();
  await button("Generate locally").click();
  const png = await page.getByAltText("Portrait preview").getAttribute("src");
  await page
    .locator(".chat-appearance input[type=file]")
    .last()
    .setInputFiles({
      name: "background.png",
      mimeType: "image/png",
      buffer: Buffer.from(png.split(",")[1], "base64"),
    });
  await page.locator('.chat-sample[style*="data:image/jpeg"]').waitFor();
  await button("Blue chat").click();
  await button("Save appearance").click();
  await page.getByText("Appearance saved").waitFor();
  await page.evaluate(() => window.looksLog.resume());
  await button("Close").click();
  const saved = async () => {
    await page.locator('.direct[style*="data:image/jpeg"]').waitFor();
    assert.equal(
      await page.locator(".chief .face img").getAttribute("src"),
      png,
    );
  };
  await saved();
  assert.match(
    await page.evaluate(() => localStorage.getItem("anybot.look")),
    /^mock\.main:/,
  );
  assert.deepEqual(await page.evaluate(() => window.looksLog.keys), [
    "mock.main",
  ]);
  // A failure on the second key must not discard the first key's result.
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === "looks" && key === "mock.b1") {
        window.failedRead = true;
        throw new DOMException("Test read failure");
      }
      return get.call(this, key);
    };
  });
  await page.reload();
  await saved();
  assert.equal(await page.evaluate(() => window.failedRead), true);
  await page.evaluate(prepare, ["mock.main"]);
  await page.evaluate(() => {
    window.looksLog.keys = [];
    for (const key of ["other.main", "mock.absent", "mock.main"])
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "anybot.look",
          newValue: key + ":1",
        }),
      );
  });
  await page.waitForFunction(
    () =>
      document.querySelector(".direct").style.getPropertyValue("--mine") ===
      "#22665d",
  );
  assert.deepEqual(await page.evaluate(() => window.looksLog.keys), [
    "mock.main",
  ]);
  assert.deepEqual(page.problems, []);
}

const baseline = process.argv.includes("--baseline");
const browser = await chromium.launch();
try {
  for (const n of [2, 100, 500, 1000]) {
    const bots = Array.from({ length: n }, (_, i) =>
      bot(i ? "b" + i : "main", "Helper " + i),
    );
    const keys = bots.map((b) => "mock." + b.id);
    const page = await openPage(browser, workspace(bots), {
      still: true,
      before: observe,
    });
    const ready = () =>
      page.waitForFunction(
        (n) =>
          window.looksLog.keys.length >= n &&
          window.looksLog.done === window.looksLog.opens,
        n,
        { timeout: 15000 },
      );
    await ready();
    const session = await page.context().newCDPSession(page);
    for (const rate of [1, 4]) {
      await session.send("Emulation.setCPUThrottlingRate", { rate });
      for (const populated of [false, true]) {
        const times = [];
        let log;
        for (let run = 0; run < 3; run++) {
          await page.evaluate(prepare, populated ? keys : null);
          await page.reload();
          await ready();
          log = await page.evaluate(() => window.looksLog);
          assert.deepEqual(log.keys.toSorted(), keys.toSorted());
          if (!baseline) {
            assert.equal(log.opens, 1);
            assert.deepEqual(log.modes, ["readonly"]);
          }
          if (populated)
            await page.waitForFunction(
              () =>
                document
                  .querySelector(".direct")
                  ?.style.getPropertyValue("--mine") === "#22665d",
            );
          assert.deepEqual(page.problems, []);
          times.push(+log.ms.toFixed(1));
        }
        console.log({
          n,
          rate,
          populated,
          opens: log.opens,
          transactions: log.done,
          medianMs: times.sort((a, b) => a - b)[1],
          times,
        });
      }
    }
    if (!baseline && n === 2) await checkUpdates(page);
    await page.context().close();
  }
} finally {
  await browser.close();
}
