import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, workspace, openPage } from "./mac-page.mjs";
import { official } from "../controller/official.ts";
const browser = await chromium.launch();
try {
  for (const dark of [true, false]) {
    const state = workspace([bot("one", "One"), bot("two", "Two")]);
    state.apps.accounts = [
      { id: "mail", label: "Work", active: true, app: "gmail" },
    ];
    state.apps.grants = [
      { conversation: "two", account: "mail", level: "read", revision: "one" },
    ];
    state.granola = official.find((e) => e.name === "Granola").url;
    const page = await openPage(browser, state, {
      dark,
      width: dark ? 1100 : 700,
      still: true,
    });
    await page.evaluate(() => {
      const base = window.fetch;
      // The fixture uses an insecure .invalid origin. Production runs on loopback.
      crypto.randomUUID ??= () => "00000000-0000-4000-8000-000000000001";
      const skills = [];
      let enabled = true;
      window.fetch = async (path, init) => {
        const data = JSON.parse(init?.body || "{}");
        const url = new URL(path, location.href);
        const bot = url.searchParams.get("conversation");
        if (url.pathname === "/skills") {
          if (data.op === "save") skills.push({ ...data, version: 1, bot });
          return Response.json({ skills: skills.filter((s) => s.bot === bot) });
        }
        if (url.pathname !== "/integrations" || data.action === "apps")
          return base(path, init);
        const row = {
          id: "clock",
          provider: "clock",
          tool: "current_time",
          url: "",
          status: "Verified",
          revision: "one",
        };
        if (data.action === "disable" && bot === "one") enabled = false;
        if (data.action === "installSet") window.chosen = { bot, ...data };
        return Response.json({
          items:
            bot === "one"
              ? [{ ...row, enabled }]
              : (window.chosen?.tools ?? []).map(({ tool, pin }) => ({
                  ...row,
                  id: tool,
                  provider: "custom",
                  url: mock.granola,
                  tool,
                  pin,
                  enabled: true,
                  status: "Ready to check",
                })),
          bots: [],
          capabilities: { custom: "Native", clock: "Native" },
          accounts: [{ url: mock.granola, label: "" }],
          suggestions: [{ name: "Granola", why: "Its role is about meetings" }],
          tools: ["find_notes", "list_notes"].map((name) => ({
            name,
            description: name,
            fingerprint: "a".repeat(64),
            inputSchema: {},
          })),
        });
      };
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Marketplace").click();
    await button("What it has").click();
    const toggle = page.getByRole("switch", { name: /Workspace clock/ });
    await toggle.click();
    await page.locator('.bot-shelf [aria-checked="false"]').waitFor();
    await page.locator(".shelf-bot select").selectOption("two");
    await page.getByText("Gmail · Work").waitFor();
    await page.getByText("Add a ready-made skill").click();
    await button("Review Prepare for a meeting").click();
    await button("Save skill").click();
    await page.locator(".shelf-skill summary").waitFor();
    assert.equal(
      await page
        .locator(".bot-shelf")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );
    await page.locator(".suggestions li button").click();
    await page.getByRole("checkbox", { name: /List notes/i }).check();
    await button("Add for Two").click();
    assert.deepEqual(
      await page.evaluate(() => [
        window.chosen.bot,
        window.chosen.tools.length,
        window.chosen.allBots,
      ]),
      ["two", 2, false],
    );
    await page.getByText(/Added 2 actions for Two/).waitFor();
    await page.locator(".connections .return").click();
    await button("All").click();
    const input = page.getByPlaceholder("Find integrations");
    for (const name of [
      "Google Drive",
      "Google Docs",
      "Google Calendar",
      "Google Sheets",
      "Google Slides",
      "GitHub",
      "Granola",
      "Wispr Flow",
    ]) {
      await input.fill(name);
      await page
        .locator(".market-grid button")
        .filter({ hasText: name })
        .first()
        .waitFor();
    }
    await input.fill("custom https");
    await page
      .locator(".market-grid button")
      .filter({ hasText: "Custom HTTPS" })
      .click();
    const server = page.getByLabel("Server URL");
    await server.fill("npx example");
    assert(await button("Inspect tools").isDisabled());
    await server.fill("example.test/mcp");
    assert(await button("Inspect tools").isEnabled());
    await server.fill(
      JSON.stringify({ mcpServers: { notes: { url: state.granola } } }),
    );
    assert(await button("Inspect tools").isDisabled());
    await button("Use Granola").click();
    await page
      .getByText("All actions are already installed.", { exact: false })
      .waitFor();
    assert.deepEqual(page.problems, []);
    await page.context().close();
  }
  console.log("Marketplace window passed in light and dark");
} finally {
  await browser.close();
}
