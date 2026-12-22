import { readFileSync as read, writeFileSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
mkdirSync(".lab", { recursive: true });
const html = read("dist/index.html", "utf8")
  .replace(
    /<script[^>]+src="([^"]+)"><\/script>/,
    (_, path) =>
      '<script type="module">' + read("dist" + path, "utf8") + "</script>",
  )
  .replace(
    /<link[^>]+href="([^"]+)">/,
    (_, path) => "<style>" + read("dist" + path, "utf8") + "</style>",
  );
writeFileSync(
  "dist/concept.html",
  html +
    "\n<!-- Bloub flat avatars\n" +
    read("public/third-party/bloub.txt", "utf8") +
    "-->",
);
const browser = await chromium.launch();
try {
  for (const width of [1220, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 900 } });
    await p.goto(pathToFileURL("dist/concept.html").href);
    p.setDefaultTimeout(4000);
    const click = (name) => p.getByRole("button", { name }).first().click();
    await p.getByText("Stored here:", { exact: false }).first().waitFor();
    await p.screenshot({ path: ".lab/concept-" + width + ".png" });
    if (width < 900) await click("Show details");
    await p.locator(".profile .face svg").waitFor();
    const settings = p.getByRole("button", { name: "Bot settings" });
    await settings.focus();
    await p.keyboard.press("Enter");
    await p.locator('[role="dialog"] .close:focus').waitFor();
    await p.keyboard.press("Shift+Tab");
    await p.locator('[role="dialog"] button:focus:not(.close)').waitFor();
    await p.keyboard.press("Tab");
    await p.locator('[role="dialog"] .close:focus').waitFor();
    await p.keyboard.press("Escape");
    await p.locator('[aria-label="Bot settings"]:focus').waitFor();
    await click("Library");
    await click("41s cut");
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Play preview" })
      .click();
    await click("Close");
    await click("Activity");
    await p.getByLabel("Voice for bot").selectOption("Maya");
    const toggle = p.getByRole("switch", { name: "Caption check" });
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await click("Reel Edit’s screen");
    await click("Take control");
    await click("Return to Reel Edit");
    await click("Close");
    await click("Create Routine");
    await p.getByLabel("Name", { exact: true }).fill("Daily review");
    await p.getByLabel("Instruction").fill("Check drafts");
    await click("Save");
    await p.getByText("Daily review").waitFor();
    if (width < 900) await click("Hide details");
    if (width < 640) await click("Bots");
    const grouping = p.getByLabel("Group by");
    assert.equal(await grouping.inputValue(), "Custom groups");
    assert.deepEqual(await grouping.locator("option").allInnerTexts(), [
      "Custom groups",
      "All bots",
    ]);
    await grouping.selectOption("All bots");
    await p.getByRole("heading", { name: "Bots" }).waitFor();
    await grouping.selectOption("Custom groups");
    await p.getByRole("heading", { name: "Video making" }).waitFor();
    await click("Marketplace");
    await p.getByPlaceholder("Search plugins").fill("Granola");
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Add", exact: true })
      .click();
    await click("Close");
    await click("Shorts");
    if (width < 900) await click("Show details");
    assert.equal(await p.getByLabel("Voice for bot").inputValue(), "Leo");
    assert.equal(await p.getByText("Daily review").count(), 0);
    if (width < 900) await click("Hide details");
    await p.getByPlaceholder("Message Shorts").fill("Show me both");
    await click("Send");
    await p.getByText("Show me both", { exact: true }).first().waitFor();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    console.log(width, "passed");
  }
} finally {
  await browser.close();
}
