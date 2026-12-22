// One persistent, visible profile per desktop. No debugging TCP port.
const { chromium } = require("./playwright-core");
const { createInterface } = require("node:readline");
const notes = "file:///opt/personal-ai/start.html";
// Keep the local drafting fixture out of everyday browser sessions.
const start = require("node:path")
  .basename(process.env.HOME)
  .startsWith("pai-test-")
  ? notes
  : "chrome://new-tab-page/";
let context, snapshot;
const tabKeys = new WeakMap();
function tabKey(page) {
  if (!tabKeys.has(page))
    tabKeys.set(page, require("node:crypto").randomUUID());
  return tabKeys.get(page);
}
function web(raw) {
  const u = new URL(raw);
  return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password;
}
// Playwright emulates focus even in background tabs. Match the window
// manager title and fail closed when two tabs are indistinguishable.
async function active(title) {
  const matches = [];
  for (const p of context.pages()) {
    const name = await p.title().catch(() => "");
    if (name && title === name + " - Chromium") matches.push(p);
  }
  if (matches.length !== 1) throw Error();
  return matches[0];
}
async function command(d) {
  if (d.step === "start") {
    context = await chromium.launchPersistentContext(
      process.env.HOME + "/browser",
      {
        executablePath: "/usr/bin/chromium",
        headless: false,
        chromiumSandbox: true,
        viewport: null,
        acceptDownloads: false,
        args: [
          "--start-maximized",
          "--disable-background-networking",
          "--disable-session-crashed-bubble",
          "--disable-sync",
        ],
      },
    );
    context.on("close", () => process.exit());
    await (context.pages()[0] || (await context.newPage())).goto(start);
    return true;
  }
  if (d.step === "freeze") {
    snapshot = null;
    return true;
  }
  if (d.step === "navigate" && web(d.url)) {
    const tab =
      context.pages().find((p) => p.url() === d.url) ??
      (await context.newPage());
    await tab.bringToFront();
    if (tab.url() !== d.url)
      await tab.goto(d.url, { waitUntil: "commit", timeout: 6500 });
    return true;
  }
  if (d.step === "tabs")
    return Promise.all(
      context
        .pages()
        .slice(0, 40)
        .map(async (p) => ({
          id: tabKey(p),
          name: (await p.title().catch(() => "")).slice(0, 100) || "Untitled",
        })),
    );
  if (d.step === "activate") {
    const p = context.pages().find((tab) => tabKey(tab) === d.tab);
    if (!p) throw Error();
    snapshot = null;
    await p.bringToFront();
    return true;
  }
  const page = await active(d.title);
  if (d.step === "selection" && (page.url() === notes || web(page.url()))) {
    return page.evaluate(() => {
      if (
        document.querySelector("input[type=password]") ||
        document.activeElement?.matches("input,textarea,[contenteditable]")
      )
        return "";
      return document.getSelection()?.toString().slice(0, 3000) ?? "";
    });
  }
  if (d.step === "next") {
    const tabs = context.pages();
    await tabs[(tabs.indexOf(page) + 1) % tabs.length].bringToFront();
    return true;
  }
  if (d.step === "back") {
    await page.goBack({ waitUntil: "commit", timeout: 4000 });
    return true;
  }
  if (page.url() === "chrome://new-tab-page/" && d.step === "observe") {
    snapshot = null;
    return { title: "New Tab", site: "New Tab", text: "", controls: [] };
  }
  if (page.url() !== notes && !web(page.url())) throw Error();
  if (d.step === "scroll") {
    await page.mouse.wheel(0, d.index < 0 ? -460 : 460);
    return true;
  }
  if (d.step === "observe") {
    await page
      .waitForLoadState("domcontentloaded", { timeout: 3200 })
      .catch(() => {});
    const view = await page.evaluate(() => {
      const targets = Array.from(
        document.querySelectorAll(
          "a[href],button,[role=button],input[type=search],textarea,input[type=text]",
        ),
      );
      const controls = targets
        .map((node, id) => {
          const rect = node.getBoundingClientRect();
          const name = (
            node.innerText ||
            node.getAttribute("aria-label") ||
            node.placeholder ||
            node.title ||
            node.querySelector("img")?.alt ||
            ""
          )
            .trim()
            .slice(0, 100);
          if (
            !name ||
            !rect.width ||
            !rect.height ||
            node.disabled ||
            !node.checkVisibility()
          )
            return null;
          const kind = node.matches("a")
            ? "link"
            : node.matches("input,textarea")
              ? "field"
              : "button";
          return { name, kind, id, href: node.href || "" };
        })
        .filter(Boolean)
        .slice(0, 120);
      return {
        title: document.title,
        heading: document
          .querySelector("h1,[role=heading]")
          ?.innerText?.slice(0, 250),
        text: document.body.innerText.slice(0, 14000),
        controls,
      };
    });
    snapshot = { page, url: page.url(), controls: view.controls };
    return {
      ...view,
      controls: view.controls.map(({ kind, name }) => ({ kind, name })),
      site: page.url() === notes ? "Workspace" : new URL(page.url()).hostname,
    };
  }
  if (snapshot?.page !== page || snapshot.url !== page.url()) throw Error();
  const item = snapshot.controls[d.index];
  const node = await page
    .locator(
      "a[href],button,[role=button],input[type=search],textarea,input[type=text]",
    )
    .nth(item.id)
    .elementHandle({ timeout: 800 });
  if (
    !(await node.evaluate(
      (el, c) =>
        (el.href || "") === c.href &&
        (
          el.innerText ||
          el.getAttribute("aria-label") ||
          el.placeholder ||
          el.title ||
          el.querySelector("img")?.alt ||
          ""
        )
          .trim()
          .slice(0, 100) === c.name,
      item,
    ))
  )
    throw Error();
  if (d.step === "follow" && item.kind !== "field") {
    if (item.kind === "link" && !web(item.href)) throw Error();
    if (
      await node.evaluate(
        (el) => !!el.closest("form") || el.hasAttribute("download"),
      )
    )
      throw Error();
    await node.click({ timeout: 2400 });
  } else if (
    d.step === "fill" &&
    item.kind === "field" &&
    typeof d.text === "string" &&
    d.text.length <= 400
  ) {
    await node.fill(d.text, { timeout: 1600 });
  } else throw Error();
  snapshot = null;
  return true;
}
(async () => {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      console.log(JSON.stringify({ value: await command(JSON.parse(line)) }));
    } catch {
      console.log('{"error":true}');
    }
  }
  await context?.close();
})();
