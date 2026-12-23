import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  conversations,
  database,
  emit,
  mockComputer,
  roster,
  schedules,
  seed,
} from "./design-fixture.mjs";

// Matched captures for comparing two builds of the interface. Every run uses
// the same data, clock, window sizes and scroll anchors, with motion disabled.
// COMPARE_OUT names the output directory. It stays under the ignored .lab folder.
// COMPARE_WEBKIT=1 also captures the main sizes in the macOS webview.
export async function compare({ page, click, request, path }) {
  const out = ".lab/" + (process.env.COMPARE_OUT || "compare");
  mkdirSync(out, { recursive: true });
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  await page.clock.setFixedTime(noon);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const report = {};
  const shot = async (name, width, height) => {
    await page.setViewportSize({ width, height });
    // Rest the pointer where nothing reacts to hover.
    await page.mouse.move(1, 1);
    await page.waitForTimeout(400);
    await page.screenshot({
      path: out + "/" + name + ".png",
      animations: "disabled",
    });
    report[name] = await page.evaluate(measure);
    assert.equal(report[name].overflow, false, name + " scrolls sideways");
  };
  const theme = async (name) => {
    await click("Settings");
    await page.getByText(name, { exact: true }).click();
    await click("Close");
  };
  // New owner. Nothing seeded.
  await page.reload();
  await page.locator(".welcome").waitFor();
  await shot("new-owner", 1440, 900);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator(".welcome").waitFor();
  await shot("new-owner-phone", 390, 844);

  const ids = await roster(request);
  const db = await database(path);
  try {
    await conversations(db, ids);
    await schedules(request, ["Weekly review", "Month end"]);
    await mockComputer(page);
    await page.setViewportSize({ width: 1440, height: 994 });
    await page.reload();
    await page.locator(".turn").nth(3).waitFor();
    await page.locator(".schedule-line").nth(2).waitFor();
    await page.waitForTimeout(1800);
    await shot("activity", 1440, 994);
    await shot("wide", 2000, 1380);
    await click("Library");
    await page.waitForTimeout(500);
    await shot("library", 1440, 994);
    await click("Activity");
    await click("Hide details");
    await shot("closed", 1440, 826);
    await click("Show details");
    await theme("Light");
    await shot("light", 1440, 900);
    await theme("Dark");
    await shot("compact", 1060, 720);
    await page.setViewportSize({ width: 1220, height: 800 });
    await click("Chief of Staff’s screen");
    await page.locator(".computer img").waitFor();
    const beside = page.getByRole("button", { name: "View beside chat" });
    if (await beside.count()) await beside.click();
    await shot("docked", 1220, 800);
    await click("Close");
    await page.setViewportSize({ width: 1440, height: 994 });
    await page.locator('.row[title="Atlas Research"]').click();
    await click("Bot settings");
    await shot("bot-settings", 1440, 994);
    await click("Close");
    await page.locator(".chief").click();
    await click("Settings");
    await shot("settings", 1440, 994);
    await click("Close");
    await click("Marketplace");
    await page.locator(".market-grid .connection").first().waitFor();
    await shot("marketplace", 1440, 994);
    await page.keyboard.press("Escape");
    await page
      .locator('.row[title="Atlas Research"]')
      .click({ button: "right" });
    await shot("bot-menu", 1440, 994);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator(".turn").nth(3).waitFor();
    await shot("phone", 390, 844);
    await click("Bots");
    await shot("phone-home", 390, 844);
    await page.locator('.row[title="Atlas Research"]').click();
    await shot("phone-bot", 390, 844);
    await click("More");
    await page.getByRole("menuitem", { name: "Details" }).waitFor();
    await page.getByRole("menuitem", { name: "Share chat" }).waitFor();
    await shot("phone-more", 390, 844);
    await page.keyboard.press("Escape");
    // A reply that arrives while its chat is closed sits under a line.
    assert.equal(await page.locator(".new-line").count(), 0);
    await page.waitForTimeout(600);
    await click("Bots");
    await page.locator('.row[title="Penny Finance"]').click();
    await seed(
      db,
      ids[0],
      "Remember, we don’t need prices. Just compare the features.",
      "Got it, skipping prices. I’ll line up the features side by side and flag anything only one of them has.",
      0,
    );
    await click("Bots");
    await page.locator('.row[title="Atlas Research"]').click();
    await page.locator(".new-line").waitFor();
    await shot("phone-new", 390, 844);
    if (process.env.COMPARE_WEBKIT === "1")
      execFileSync(
        "/usr/bin/swift",
        ["lab/webkit-shots.swift", path + "open.html", out],
        { stdio: "inherit" },
      );

    // Mixed live states, written the way the worker publishes them.
    const busy = [
      [ids[0], "running", "tool", "Reading “Launch notes”…"],
      [ids[2], "queued"],
      [ids[4], "running", "text", "I’m halfway through the announcement."],
      [ids[7], "writing", "writing", ""],
      [ids[9], "error", "error", "The tool could not be read."],
    ];
    for (const [bot, status, kind, value] of busy) {
      const run = await seed(db, bot, "Please continue", "", 60, status);
      if (kind) await emit(db, run, kind, value);
    }
    const review = await seed(
      db,
      ids[1],
      "/save Budget approved for November",
      "",
      60,
      "review",
    );
    await emit(db, review, "review", "Budget approved for November");
    const run = await seed(db, "main", "Check the page", "", 60, "running");
    await emit(db, run, "tool", "Opening the browser…");
    await page.setViewportSize({ width: 1440, height: 994 });
    await page.reload();
    await page.locator(".turn").nth(4).waitFor();
    if (!(await page.locator(".details").count())) await click("Show details");
    await page.waitForTimeout(4500);
    await shot("busy", 1440, 994);
    await page.locator('.row[title="Penny Finance"]').click();
    await page.getByText("Allow once").waitFor();
    await shot("review", 1440, 994);
  } finally {
    await db.end();
    writeFileSync(out + "/metrics.json", JSON.stringify(report, null, 1));
  }
  console.log("Captured " + Object.keys(report).length + " states in " + out);
}

function measure() {
  const properties = [
    "backgroundColor",
    "color",
    "fontSize",
    "lineHeight",
    "padding",
    "borderRadius",
    "gap",
  ];
  const read = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      box: [box.x, box.y, box.width, box.height].map(Math.round),
      ...Object.fromEntries(properties.map((p) => [p, style[p]])),
    };
  };
  return {
    overflow: document.documentElement.scrollWidth > innerWidth,
    rail: read("aside"),
    row: read(".row"),
    article: read(".direct article"),
    reply: read(".response .reply"),
    mine: read(".turn .mine"),
    composer: read(".composer"),
    details: read(".details"),
  };
}
