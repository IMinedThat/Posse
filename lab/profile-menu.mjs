// The menu behind the person's own row, in the whole window: where it sits,
// what it says, how the pointer and the keys use it, and where the focus goes.
// Also how the Settings sheet is laid out. Everything is made up, no port is
// used and no window shows.
//   npm run build && node --import tsx lab/profile-menu.mjs
// ONLY=place,keys runs some parts. PROFILE_SHOTS=<folder> also takes pictures.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { bot, controllerSource, openPage, workspace } from "./mac-page.mjs";

const shots = process.env.PROFILE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const state = () =>
  workspace([bot("main", "Chief"), bot("scout", "Scout"), bot("b1", "Clerk")]);
// Runs in the page. What the mock controller doesn't know by itself.
function before() {
  const fallback = window.fetch;
  const known = (window.known = {
    update: { available: false },
    refuse: 0,
    history: [{ runs: 14 }, { runs: 9 }],
    asked: [],
    restarts: 0,
  });
  window.fetch = async (path, init) => {
    let input = {};
    try {
      input = JSON.parse(init.body);
    } catch {}
    if (path === "/updates") {
      if (input.op !== "restart") return Response.json(known.update);
      known.restarts++;
      return Response.json(known.update, { status: known.refuse || 200 });
    }
    if (path === "/owner-logout") {
      known.left = true;
      return Response.json({}, { status: 500 });
    }
    if (input.op === "usageHistory") {
      known.asked.push(input);
      return known.history
        ? Response.json({ rows: known.history })
        : Response.json({}, { status: 500 });
    }
    if (input.op === "accounts")
      return Response.json({
        subscription: true,
        canLogin: true,
        claudeInstalled: true,
        claudeFound: true,
        claude: true,
        keys: { "api-key": {}, anthropic: {}, gemini: {} },
      });
    if (input.op === "desktopLogin")
      return Response.json({ available: true, enabled: false });
    return fallback(path, init);
  };
}
const newer = {
  available: true,
  auto: true,
  state: "ready",
  version: "9.9.9-beta.1",
  percent: 100,
  manual: false,
};

const browser = await chromium.launch();
const rowOf = (page) => page.locator(".account-link");
const menuOf = (page) => page.getByRole("menu", { name: "Account menu" });
const subOf = (page) => page.getByRole("menu", { name: "More" });
const item = (page, name) => page.getByRole("menuitem", { name });
const open = async (options = {}) => {
  const page = await openPage(browser, state(), {
    still: true,
    preferences: { displayName: options.name ?? "Robin Vale" },
    ...options,
    before,
  });
  await page.locator(".composer").waitFor({ state: "attached" });
  return page;
};
const labels = (menu) =>
  menu.evaluate((el) =>
    [...el.querySelectorAll('[role="menuitem"]')]
      .filter((x) => x.closest('[role="menu"]') === el)
      .map((x) => x.querySelector("span").textContent),
  );
const focused = (page) =>
  page.evaluate(
    () =>
      document.activeElement.ariaLabel ??
      document.activeElement.querySelector("span")?.textContent ??
      document.activeElement.tagName,
  );
const gone = (page) => menuOf(page).waitFor({ state: "hidden" });
const picture = (page, name) =>
  shots && page.screenshot({ path: `${shots}/${name}.png` });

const parts = {
  // Right above the row, in line with it, and inside the window.
  async place() {
    const page = await open();
    const row = rowOf(page),
      menu = menuOf(page);
    assert.equal(await page.locator(".settings-quick").count(), 0);
    assert.equal(await row.getAttribute("aria-expanded"), "false");
    for (const part of [".initials", "span:last-child"]) {
      await row.locator(part).click();
      await menu.waitFor();
      assert.equal(await row.getAttribute("aria-expanded"), "true");
      // The same place closes it.
      await row.locator(part).click();
      await gone(page);
      assert.equal(await row.getAttribute("aria-expanded"), "false");
    }
    const bounds = async (what) => {
      await row.click();
      await menu.waitFor();
      const [at, box] = [await row.boundingBox(), await menu.boundingBox()];
      const { width, height } = page.viewportSize();
      assert.equal(box.width, 245, what);
      assert.ok(Math.abs(box.x - Math.max(8, at.x)) < 1, "in line, " + what);
      assert.ok(box.x + box.width <= width - 8, what);
      assert.ok(box.y >= 8 && box.y + box.height <= height - 8, what);
      return { at, box };
    };
    for (const [width, height] of [
      [1440, 900],
      [901, 600],
      [700, 420],
    ]) {
      await page.setViewportSize({ width, height });
      const { at, box } = await bounds(width + " px");
      const gap = at.y - box.y - box.height;
      assert.ok(gap >= 4 && gap <= 8, `${gap} px above the row`);
      await page.keyboard.press("Escape");
    }
    const first = item(page, "Settings");
    await row.click();
    assert.equal((await first.boundingBox()).height, 34);
    assert.deepEqual(
      await first.locator("svg").evaluate((el) => {
        const { width, height } = el.getBoundingClientRect();
        return [width, height, getComputedStyle(el).padding];
      }),
      [16, 16, "0px"],
    );
    // A window that changes its size has no place for it any more.
    await page.setViewportSize({ width: 1220, height: 800 });
    await gone(page);

    // Only faces: the initials alone do the same.
    await page.getByRole("button", { name: "Compact bot list" }).click();
    assert.equal(await row.locator("span:last-child").isVisible(), false);
    const { at, box } = await bounds("only faces");
    assert.ok(box.y + box.height < at.y);
    await page.keyboard.press("Escape");

    // On a phone the row is at the top, so the menu goes below it.
    await page.setViewportSize({ width: 390, height: 780 });
    await page.getByRole("button", { name: "Bots", exact: true }).click();
    const phone = await bounds("phone");
    assert.ok(phone.box.y > phone.at.y + phone.at.height, "below");
    assert.equal((await first.boundingBox()).height, 44, "room for a finger");
    await item(page, "More").click();
    const sub = await subOf(page).boundingBox();
    assert.ok(sub.x >= 8 && sub.x + sub.width <= 382, "submenu on a phone");
    await subOf(page).getByRole("menuitem", { name: "Devices" }).click();
    await page.getByRole("heading", { name: "Devices" }).waitFor();
    return page;
  },

  // Only what is true and works.
  async words() {
    const page = await open();
    const menu = menuOf(page),
      usage = item(page, /^Usage/);
    await rowOf(page).click();
    await usage.getByText("23 runs this week").waitFor();
    assert.deepEqual(await labels(menu), [
      "Usage",
      "Settings",
      "More",
      "Accounts",
    ]);
    const [asked] = await page.evaluate(() => known.asked);
    assert.equal(asked.all, true);
    assert.equal(asked.edges.length, 8, "seven days");
    assert.ok(asked.edges[0] <= Date.now() && asked.edges[7] > Date.now());
    const again = async (change, value) => {
      await page.keyboard.press("Escape");
      await gone(page);
      await page.evaluate(change, value);
      await rowOf(page).click();
      await menu.waitFor();
    };
    await again(() => (known.history = [{ runs: 1 }]));
    await usage.getByText("1 run this week").waitFor();
    await again(() => (known.history = []));
    await usage.getByText("0 runs this week").waitFor();
    // Unknown is not zero.
    const before = await page.evaluate(() => known.asked.length);
    await again(() => (known.history = undefined));
    await page.waitForFunction((n) => known.asked.length > n, before);
    await page.waitForTimeout(50);
    assert.equal((await usage.innerText()).trim(), "Usage");

    // An update that waits, and one a bot is in the way of.
    await again((update) => {
      known.update = update;
      known.refuse = 423;
    }, newer);
    const restart = item(page, "Restart to update");
    await restart.waitFor();
    assert.equal((await labels(menu))[0], "Restart to update");
    await restart.click();
    await menu.getByText(/A bot is still working/).waitFor();
    assert.equal(await page.evaluate(() => known.restarts), 1);
    assert.ok(await menu.isVisible(), "it stays to say so");
    // Nothing to press while it is still on its way.
    await again(
      () => (known.update = { ...known.update, state: "downloading" }),
    );
    await page.waitForTimeout(80);
    assert.equal(await restart.count(), 0);
    await again(
      () => (known.update = { ...known.update, state: "ready", manual: true }),
    );
    await item(page, "Download update").waitFor();
    assert.equal(await item(page, /Sign out/).count(), 0);
    assert.doesNotMatch(await menu.innerText(), /upgrade|premium|pro\b/i);
    // Signing out is only for a server of one's own.
    await again(() => (sessionStorage.webOwner = "yes"));
    await item(page, "Sign out of this server").click();
    await menu.getByRole("alert").waitFor();
    assert.ok(await page.evaluate(() => known.left && sessionStorage.webOwner));
    return page;
  },

  // The keys, and where the focus goes afterwards.
  async keys() {
    const page = await open();
    const menu = menuOf(page),
      sub = subOf(page),
      name = "Account menu, Robin Vale";
    const press = async (key, now) => {
      await page.keyboard.press(key);
      assert.equal(await focused(page), now, "after " + key);
    };
    await rowOf(page).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.activeElement.role === "menuitem",
    );
    assert.equal(await focused(page), "Usage");
    await press("ArrowDown", "Settings");
    await press("End", "Accounts");
    await press("ArrowDown", "Usage");
    await press("ArrowUp", "Accounts");
    await press("Home", "Usage");
    await press("m", "More");
    assert.equal(await sub.isVisible(), false);
    await press("ArrowRight", "Personalization");
    await press("ArrowUp", "About Posse");
    await press("ArrowLeft", "More");
    assert.equal(await sub.isVisible(), false);
    await press("Enter", "Personalization");
    // Escape goes back one step at a time.
    await press("Escape", "More");
    assert.ok(await menu.isVisible());
    await press("Escape", name);
    await gone(page);
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(
      () => document.activeElement.role === "menuitem",
    );
    await press("Tab", name);
    await gone(page);
    // Choosing goes there, and closing the page comes back to the row.
    for (const [keys, title] of [
      [["ArrowDown"], "General"],
      [["ArrowDown", "ArrowDown", "ArrowRight", "s"], "Shortcuts"],
      [[], "Usage"],
      [["End"], "Accounts"],
    ]) {
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => document.activeElement.role === "menuitem",
      );
      for (const key of keys) await page.keyboard.press(key);
      await page.keyboard.press("Enter");
      await page.locator(".preference-page > h3", { hasText: title }).waitFor();
      assert.equal(await menu.isVisible(), false);
      await page.locator("[role=dialog] > .close").click();
      assert.equal(await focused(page), name);
    }
    // The window's own shortcuts still work with the menu open.
    await page.keyboard.press("Enter");
    await menu.waitFor();
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Search chats" }).waitFor();
    assert.equal(await menu.isVisible(), false);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+,");
    await page.getByRole("dialog", { name: "Bot settings" }).waitFor();
    await page.keyboard.press("Escape");
    return page;
  },

  // The pointer: one highlight, a submenu that waits for it, a click outside.
  async pointer() {
    const page = await open();
    const menu = menuOf(page),
      sub = subOf(page);
    await rowOf(page).click();
    await menu.waitFor();
    // A menu opened with the mouse starts with nothing chosen.
    await page.waitForFunction(
      () => document.activeElement.ariaLabel === "Account menu",
    );
    await item(page, "Settings").hover();
    assert.equal(await focused(page), "Settings");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(page), "More", "the keys go on from there");
    await item(page, "More").hover();
    await sub.waitFor();
    const [box, beside] = [await menu.boundingBox(), await sub.boundingBox()];
    assert.ok(beside.x >= box.x + box.width, "beside the menu");
    assert.ok(beside.y + beside.height <= 792);
    // Straight across the row above on the way there.
    await item(page, "Settings").hover();
    await page.waitForTimeout(80);
    await sub.getByRole("menuitem", { name: "Personalization" }).hover();
    await page.waitForTimeout(400);
    assert.ok(await sub.isVisible(), "it waited");
    await item(page, /^Usage/).hover();
    await sub.waitFor({ state: "hidden" });
    assert.ok(await menu.isVisible());
    // With the submenu open, the rows beside it still take the first click.
    await item(page, "More").click();
    await sub.waitFor();
    await item(page, "Settings").click();
    await page
      .locator(".preference-page > h3", { hasText: "General" })
      .waitFor();
    await page.keyboard.press("Escape");
    // A click outside puts both away.
    await rowOf(page).click();
    await item(page, "More").click();
    await sub.waitFor();
    await page.mouse.click(760, 300);
    await gone(page);
    assert.equal(await sub.isVisible(), false);
    // The connectors keep their own button, one press away.
    await page
      .getByRole("button", { name: "Marketplace", exact: true })
      .click();
    await page.getByRole("dialog", { name: "Marketplace" }).waitFor();
    return page;
  },

  // The sheet: its name in the middle, controls at one edge, nothing cut off.
  async sheet() {
    const page = await open({ name: "A name as long as anyone may choose it" });
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await rowOf(page).click();
    await item(page, "Settings").click();
    const nav = page.locator(".preferences nav button");
    for (const width of [1440, 1000, 760, 681, 680, 390]) {
      await page.setViewportSize({ width, height: 780 });
      for (const name of ["General", "Accounts", "Computer", "About"]) {
        await nav.filter({ hasText: name }).click();
        await page
          .locator(".preference-page > h3", { hasText: name })
          .waitFor();
        const seen = await dialog.evaluate((el) => {
          const box = (x) => x.getBoundingClientRect();
          const page = el.querySelector(".preference-page");
          const range = document.createRange();
          range.selectNodeContents(page.querySelector("h3"));
          const middle = (r) => r.x + r.width / 2;
          // What stands at the end of each row, measured to its group's edge.
          const ends = [
            ...page.querySelectorAll(
              ".preference-group > * > :is(i, select, input:not([type=radio])):last-child",
            ),
          ].map((x) =>
            Math.round(
              box(x.closest(".preference-group")).right - box(x).right,
            ),
          );
          const [close, title] = [box(el.querySelector(".close")), box(el)];
          return {
            off: Math.abs(
              middle(range.getBoundingClientRect()) - middle(box(page)),
            ),
            ends: [...new Set(ends)],
            corner: [title.right - close.right, close.top - title.top],
            wide: page.scrollWidth - page.clientWidth,
            narrow: Math.min(
              ...[...page.querySelectorAll(".account b")].map(
                (b) => box(b).width,
              ),
            ),
          };
        });
        const where = name + " at " + width;
        assert.ok(seen.off < 1.5, "title in the middle, " + where);
        assert.ok(seen.ends.length <= 1, `${where}: ends at ${seen.ends}`);
        assert.ok(
          seen.corner.every((x) => x > 0 && x < 20),
          `close, ${where}: ${seen.corner}`,
        );
        assert.ok(seen.wide <= 0, "scrolls sideways, " + where);
        assert.ok(seen.narrow > 60, "names in Accounts, " + where);
      }
    }
    // The bar stays while the page goes on under it.
    await nav.filter({ hasText: "General" }).click();
    const title = page.locator(".preference-page > h3");
    const top = (await title.boundingBox()).y;
    await page
      .locator(".preference-page")
      .evaluate((el) => (el.scrollTop = 200));
    assert.equal((await title.boundingBox()).y, top);
    await page.locator('[data-page="Shortcuts"]').click();
    assert.equal(await focused(page), "Back to General");
    await page.keyboard.press("Enter");
    await page.getByLabel("Suggest bots in the sidebar").check();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    return page;
  },

  // Both themes, each shape of the list.
  async looks() {
    for (const dark of [true, false])
      for (const [shape, width] of [
        ["names", 1220],
        ["faces", 1220],
        ["phone", 390],
      ]) {
        const page = await open({ dark, width, height: 780, scale: 2 });
        await page.evaluate((u) => (known.update = u), newer);
        if (shape === "faces")
          await page.getByRole("button", { name: "Compact bot list" }).click();
        if (shape === "phone")
          await page.getByRole("button", { name: "Bots", exact: true }).click();
        await rowOf(page).click();
        await item(page, "Restart to update").waitFor();
        await item(page, /^Usage/)
          .getByText("23 runs this week")
          .waitFor();
        await item(page, "More").click();
        await subOf(page).waitFor();
        const seen = await menuOf(page).evaluate((el) => {
          const canvas = document.createElement("canvas").getContext("2d", {
            willReadFrequently: true,
          });
          const light = (color) => {
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(
              (c) =>
                c / 255 <= 0.04045
                  ? c / 255 / 12.92
                  : ((c / 255 + 0.055) / 1.055) ** 2.4,
            );
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const back = light(getComputedStyle(el).backgroundColor);
          return {
            contrast: [...el.querySelectorAll("span, small")].map((x) => {
              const word = light(getComputedStyle(x).color);
              return (
                (Math.max(word, back) + 0.05) / (Math.min(word, back) + 0.05)
              );
            }),
            cut: [...el.querySelectorAll("span, small")]
              .filter((x) => x.scrollWidth > x.clientWidth + 1)
              .map((x) => x.textContent),
            round: getComputedStyle(el).borderRadius,
          };
        });
        assert.ok(Math.min(...seen.contrast) >= 4.5, "readable: " + shape);
        assert.deepEqual(seen.cut, [], shape);
        assert.equal(seen.round, "16px");
        await picture(page, `${dark ? "dark" : "light"}-${shape}`);
        assert.deepEqual(page.problems, []);
        await page.context().close();
      }
  },
};

// The Mac's own webview, never on screen, with real clicks and keys.
async function webview() {
  const dir = mkdtempSync(tmpdir() + "/profile-menu-");
  let child;
  try {
    cpSync("dist", dir, { recursive: true });
    const setup = `(${controllerSource})(${JSON.stringify({
      state: state(),
      workspaceKey: "mock",
    })});
    (${before})();
    window.problems = [];
    addEventListener("error", (e) => problems.push(e.message));
    window.wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    window.$ = (s) => document.querySelector(s);
    window.pick = (name) => [...document.querySelectorAll(".profile-menu [role=menuitem]")].find((x) => x.textContent.startsWith(name));
    window.at = (el) => { const { x, y, width, height } = el.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; };
    window.up = (s) => !!$(s)?.matches(":popover-open");`;
    // From a file, scripts only run in place.
    const html = readFileSync(dir + "/index.html", "utf8");
    const script = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/);
    const code = readFileSync(dir + script[1], "utf8");
    writeFileSync(dir + "/setup.js", setup);
    writeFileSync(
      dir + "/index.html",
      html
        .replace(
          "<head>",
          () =>
            '<head><meta name="local-controller" content="3"><script src="setup.js"></script>',
        )
        .replace(script[0], "")
        .replace(/(href|src)="\//g, '$1="./')
        .replaceAll(" crossorigin", "")
        .replace(
          "</body>",
          () =>
            '<script type="module">' +
            code.replaceAll("</script", "<\\/script") +
            "</script></body>",
        ),
    );
    execFileSync("swiftc", ["lab/mail-editor.swift", "-o", dir + "/webview"], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    child = spawn(dir + "/webview", [dir + "/index.html"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const ask = async (command) => {
      child.stdin.write(JSON.stringify(command) + "\n");
      const { value, error } = JSON.parse((await lines.next()).value);
      if (error) throw Error(error);
      return value;
    };
    const js = (code) => ask({ js: code });
    const click = async (what) => {
      const { x, y } = await js(`return at(${what})`);
      for (const mouse of ["down", "up"]) await ask({ mouse, x, y });
      await js("await wait(80)");
    };
    const key = async (code, text) => {
      await ask({ code, text, mods: [] });
      await js("await wait(80)");
    };
    const is = async (code, message) => {
      const end = Date.now() + 8000;
      while (!(await js(`return !!(${code})`).catch(() => false))) {
        if (Date.now() > end) throw Error("In the webview: " + message);
        await new Promise((done) => setTimeout(done, 25));
      }
    };
    await is('$(".composer") && $(".account-link")', "the window didn't open");
    const row = '$(".account-link")';
    await click(row);
    await is('up("#profile-menu") && pick("Usage")', "it didn't open");
    await is('/23 runs/.test(pick("Usage").textContent)', "no summary");
    if (shots) await ask({ shot: shots + "/webkit-menu.png" });
    await click(row);
    await is('!up("#profile-menu")', "a second click didn't close it");
    await click(row);
    await click('pick("More")');
    await is('up(".profile-menu .profile-menu")', "no submenu");
    if (shots) await ask({ shot: shots + "/webkit-more.png" });
    await key(53, "\u001b");
    await is('!up(".profile-menu .profile-menu")', "Escape left the submenu");
    assert.ok(await js('return up("#profile-menu")'), "only one layer");
    await key(53, "\u001b");
    await is('!up("#profile-menu")', "Escape left the menu");
    await is(`document.activeElement === ${row}`, "the focus got lost");
    await key(126, "\uf700");
    await is('document.activeElement === pick("Usage")', "no first item");
    await key(125, "\uf701");
    await key(36, "\r");
    await is(
      '$(".preference-page > h3")?.textContent === "General"',
      "no page",
    );
    await js("await wait(400)");
    const line = (what) =>
      js(`return at($(".preference-page .appearance ${what}")).y`);
    assert.ok(
      Math.abs((await line("legend")) - (await line("label"))) < 2,
      "Appearance has its choices beside it",
    );
    if (shots) await ask({ shot: shots + "/webkit-settings.png" });
    await key(53, "\u001b");
    await is(`!$(".preferences") && document.activeElement === ${row}`, "back");
    assert.deepEqual(await js("return problems"), []);
  } finally {
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.platform === "darwin") parts.webview = webview;

const only = process.env.ONLY?.split(",") ?? Object.keys(parts);
try {
  // Pages of their own, so all of them can run at once.
  const ended = await Promise.allSettled(
    only.map(async (name) => {
      const page = await parts[name]();
      if (page) assert.deepEqual(page.problems, [], name);
      console.log(name + " passed");
    }),
  );
  const failed = ended.flatMap((r, i) =>
    r.reason ? [only[i] + ": " + r.reason.stack] : [],
  );
  if (failed.length) throw Error(failed.join("\n\n"));
} finally {
  await browser.close();
}
