// Portless, synthetic desktop window. Run after building the integrated UI.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";
const browser = await chromium.launch();
try {
  for (const dark of [true, false]) {
    let seq = 1;
    const main = Array.from({ length: 24 }, (_, i) => {
      const run = "turn" + i;
      return [
        {
          seq: ++seq,
          run,
          kind: "user",
          value: "Question " + i,
          created: "2026-12-25T09:00:00Z",
        },
        {
          seq: ++seq,
          run,
          kind: "text",
          value:
            "Reply " + i + " for @Scout. " + "Some sample words. ".repeat(10),
        },
        { seq: ++seq, run, kind: "done", value: "" },
      ];
    }).flat();
    const page = await openPage(
      browser,
      workspace([bot("main", "Chief"), bot("scout", "Scout")], {
        events: { main },
      }),
      { dark, still: true, height: 660 },
    );
    const item = (name) => page.getByRole("menuitem", { name, exact: true });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const last = page.locator(".response").last();
    const more = last.getByRole("button", { name: "More reply actions" });
    const composer = page.getByRole("textbox", { name: "Message Chief" });
    await composer.fill("Draft");
    const prompt = page.locator(".turn .mine").last();
    await prompt.click({ button: "right" });
    await item("Add to draft").click();
    assert.equal(await composer.inputValue(), "Draft\nQuestion 23");
    await button("Message actions").last().focus();
    await page.keyboard.press("Shift+F10");
    await item("Quote message").click();
    await button("Remove quote").click();
    assert.equal(await composer.inputValue(), "Draft\nQuestion 23");
    const thread = page.locator(".direct article");
    await more.click();
    await item("Reply details").waitFor();
    await thread.hover({ position: { x: 10, y: 180 } });
    await page.mouse.wheel(0, -180);
    await page.getByRole("button", { name: /Jump to latest/ }).waitFor();
    await item("Reply details").waitFor({ state: "detached" });
    await thread.evaluate((n) => (n.scrollTop = n.scrollHeight));
    await more.focus();
    await page.keyboard.press("Shift+F10");
    await item("React to reply").focus();
    assert.equal(
      await item("React to reply").evaluate((n) => n.getAnimations().length),
      0,
    );
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("h");
    await page.keyboard.press("Enter");
    await button("Remove reaction: Helpful").waitFor();
    assert(await more.evaluate((el) => document.activeElement === el));
    await last
      .locator(".reply")
      .click({ button: "right", position: { x: 6, y: 6 } });
    await item("Like reply").click();
    await button("Remove reaction: Like").waitFor();
    await page.reload();
    await button("Remove reaction: Like").waitFor();
    if (!(await button("Activity").isVisible()))
      await button("Details").click();
    await button("Activity").focus();
    await page.keyboard.press("ArrowRight");
    await page.getByText("Your reactions", { exact: true }).waitFor();
    await button("Jump to section").click();
    await item("Pinned messages").click();
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent),
      "Pinned messages",
    );
    const pane = page.locator(".details .profile");
    const at = await pane.evaluate((n) => n.scrollTop);
    assert(at > 0);
    await button("Activity").click();
    await button("Library").click();
    await page.waitForFunction(
      (at) =>
        Math.abs(document.querySelector(".details .profile").scrollTop - at) <
        2,
      at,
    );
    await button("Remove reaction: Like").click();
    await page
      .getByText("Your reactions", { exact: true })
      .waitFor({ state: "detached" });
    await page.locator(".chief").click({ button: "right" });
    await item("Chat appearance").click();
    await button("Generate locally").click();
    const image = page.getByAltText("Portrait preview");
    const first = await image.getAttribute("src");
    assert(first.startsWith("data:image/png"));
    await button("Generate locally").click();
    assert.notEqual(await image.getAttribute("src"), first);
    await button("Pine chat").click();
    const upload = page.locator(".chat-appearance input[type=file]").first();
    await upload.setInputFiles({
      name: "broken.png",
      mimeType: "image/png",
      buffer: Buffer.from("broken"),
    });
    await page.getByText("Choose a JPEG, PNG or WebP up to 8 MB.").waitFor();
    await upload.setInputFiles({
      name: "sample.png",
      mimeType: "image/png",
      buffer: Buffer.from(first.split(",")[1], "base64"),
    });
    await page.getByLabel("Zoom", { exact: true }).fill("2");
    assert((await image.getAttribute("src")).startsWith("data:image/jpeg"));
    await button("Save appearance").click();
    await page.locator(".chief .face img").waitFor();
    await page.reload();
    await page.locator(".chief .face img").waitFor();
    await page.locator(".chief").click({ button: "right" });
    await item("Chat appearance").click();
    await button("Remove photo").click();
    await button("Save appearance").click();
    await page.locator(".chief .face img").waitFor({ state: "detached" });
    assert.equal(
      await page
        .locator(".direct")
        .evaluate((n) => n.style.getPropertyValue("--mine")),
      "#22665d",
    );
    await button("Reset appearance").click();
    await button("Save appearance").click();
    await page.waitForFunction(
      () =>
        document.querySelector(".direct").style.getPropertyValue("--mine") !==
        "#22665d",
    );
    assert.deepEqual(page.problems, []);
    await page.context().close();
    console.log("Chat wave passed", dark ? "dark" : "light");
  }
} finally {
  await browser.close();
}
