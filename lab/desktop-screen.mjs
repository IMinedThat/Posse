import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import {
  conversations,
  database,
  mockComputer,
  roster,
  schedules,
} from "./design-fixture.mjs";

// Watching and taking over a computer beside the chat. The guest is a stand-in
// that follows the controller's lease rules. check-computers covers the real one.
export async function screen({ page, click, request, path }) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const ids = await roster(request);
  const db = await database(path);
  await conversations(db, ids);
  await db.end();
  await schedules(request, ["Weekly review", "Month end"]);
  const guest = await mockComputer(page);
  const main = guest.display("main");
  const out = process.env.FLOW_OUT && ".lab/" + process.env.FLOW_OUT;
  if (out) mkdirSync(out, { recursive: true });
  const shot = (name) =>
    out && page.screenshot({ path: out + "/screen-" + name + ".png" });
  const size = (width, height = 640) =>
    page.setViewportSize({ width, height }).then(() => page.waitForTimeout(80));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const toggle = button("View Chief of Staff’s computer");
  const field = page.getByPlaceholder("Message Chief of Staff");
  const status = page.locator(".desk-state");
  const says = (text) => status.filter({ hasText: text }).waitFor();
  const docked = () => page.locator("main[data-docked]").count();
  const ops = (from = 0) => guest.log.slice(from).map((l) => l.op);
  const passive = (from) =>
    assert.deepEqual(
      ops(from).filter((op) => !["targets", "preview", "frame"].includes(op)),
      [],
      "watching sends no input or claim",
    );

  await size(1220);
  await page.reload();
  await page.locator(".turn").nth(3).waitFor();
  await toggle.waitFor();
  await page.locator(".desktop-tile").waitFor();
  assert.equal(ops().includes("frame"), false, "nothing starts a computer");

  // One click watches. The draft, reading place and details stay as they were.
  await field.fill("Half a thought");
  const place = () =>
    page.evaluate(() => [
      Math.round(
        document.querySelectorAll(".turn")[1].getBoundingClientRect().top,
      ),
      document.querySelector(".profile")?.scrollTop,
    ]);
  await page.locator(".direct article").hover();
  await page.mouse.wheel(0, -300);
  await page.locator(".profile").hover();
  await page.mouse.wheel(0, 90);
  await page.waitForTimeout(250);
  const before = await place();
  assert(before[1] > 40, "details scrolled");
  let mark = guest.log.length;
  await toggle.click();
  await page.locator(".computer img").waitFor();
  await says("View only");
  assert.equal(await docked(), 1);
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  const box = await page.locator(".direct").boundingBox();
  assert(box.width >= 420, "chat keeps its room, " + box.width);
  await field.pressSequentially(" continued");
  assert.equal(await field.inputValue(), "Half a thought continued");
  await page.waitForTimeout(3300);
  passive(mark);
  assert.equal(ops(mark).includes("preview"), false, "one stream");
  await shot("docked");
  await click("Close");
  await page.locator(".profile").waitFor();
  assert.deepEqual(await place(), before, "back where it was");
  mark = guest.log.length;
  await page.waitForTimeout(3300);
  assert.equal(ops(mark).includes("frame"), false, "viewer stopped");
  assert(ops(mark).includes("preview"), "thumbnail resumed");

  // The room beside the chat decides, not one breakpoint.
  for (const [width, beside] of [
    [900, 0],
    [901, 0],
    [947, 0],
    [959, 1],
    [960, 1],
    [1440, 1],
  ]) {
    await size(width);
    // Below 901 the details cover the chat and its header.
    if (width === 900) await click("Hide details");
    await toggle.click();
    await page.locator(".computer img").waitFor();
    assert.equal(await docked(), beside, "docked at " + width);
    const [chat, overflow] = await page.evaluate(() => [
      document.querySelector(".direct").getBoundingClientRect().width,
      document.documentElement.scrollWidth - innerWidth,
    ]);
    if (beside) assert(chat >= 420, width + " leaves " + chat);
    assert(overflow <= 0, "no page scroll at " + width);
    if (width === 960) await shot("960");
    await page.keyboard.press("Escape");
    await page.locator(".computer").waitFor({ state: "detached" });
  }
  await click("Show details");
  // A wider bot list leaves less room and opens over the chat.
  await size(1000);
  const divider = page.getByRole("separator", { name: "Bot list width" });
  for (let i = 0; i < 8; i++) await divider.press("ArrowRight");
  await toggle.click();
  await page.locator(".computer img").waitFor();
  assert.equal(await docked(), 0);
  await click("Close");
  await divider.press("Home");

  // Control survives every layout change and every other surface.
  await size(1220);
  mark = guest.log.length;
  await toggle.click();
  await click("Take control");
  await says("You’re in control");
  await shot("control");
  const token = main.token;
  await click("Expand");
  assert.equal(await docked(), 0);
  await size(930);
  await size(1220);
  await click("View beside chat");
  await click("Add");
  await page.getByText("Attach files").waitFor();
  await page.keyboard.press("Escape");
  await click("Marketplace");
  await page.getByPlaceholder("Find integrations").waitFor();
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await page.locator(".market-grid").waitFor({ state: "detached" });
  await says("You’re in control");
  assert.equal(main.token, token);
  assert.deepEqual(
    ops(mark).filter((op) => !["frame", "preview", "targets"].includes(op)),
    ["take"],
  );
  const image = page.locator(".computer img");
  await image.click();
  await page.keyboard.press("a");
  await page.keyboard.press("Escape");
  await page.locator(".computer button:focus").waitFor();
  assert.equal(
    await page.locator(".computer button:focus").innerText(),
    "Return control",
  );
  await page.keyboard.press("Enter");
  await says("Control returned");
  assert.equal(main.paused, false);

  // Closing keeps it paused and says so everywhere.
  await click("Take control");
  await says("You’re in control");
  await click("Close");
  await page
    .locator(".desktop-tile")
    .getByText("Paused", { exact: true })
    .waitFor();
  assert.equal(await toggle.getAttribute("data-state"), "paused");
  assert.equal(await page.getByText("Control returned").count(), 0);
  await page.locator(".desktop-tile").click();
  await says("Paused");
  await click("Reclaim control");
  // An unanswered handback is never reported as done.
  guest.refuse = "resume";
  await click("Return control");
  await page.getByText("The Linux desktop did not answer.").waitFor();
  assert.equal(await page.getByText("Control returned").count(), 0);
  await says("You’re in control");
  guest.refuse = "";
  await click("Return control");
  await says("Control returned");

  // Somebody else has it.
  main.other = true;
  await says("Another window has control");
  assert(
    await button("Take control")
      .count()
      .then((n) => !n),
  );
  assert(await button("Reclaim control").isDisabled());
  main.other = false;
  await says("View only");

  // Losing the computer drops the lease but not the pause.
  await click("Take control");
  await says("You’re in control");
  main.token = "";
  guest.down = true;
  await page.getByText("disconnected while you had control").waitFor();
  await says("Disconnected");
  assert.equal(await page.getByText("Control returned").count(), 0);
  await shot("lost");
  guest.down = false;
  await click("Reconnect");
  await says("Paused");
  await click("Reclaim control");
  await click("Return control");
  await says("Control returned");

  // Details replace it, and another bot's computer never starts by itself.
  await page.locator(".direct .chat-name").click();
  await page.locator(".profile").waitFor();
  assert.equal(await docked(), 0);
  await toggle.click();
  await page.locator(".computer img").waitFor();
  await page.locator(".row").first().click();
  await page.locator(".computer").waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  assert.equal(
    guest.log.some(
      (l) => l.bot === "scout" && l.op !== "preview" && l.op !== "targets",
    ),
    false,
  );
  await page.locator(".chief").click();

  // Previews off means no background frames. Opening it still works.
  await click("Settings");
  await click("Computer");
  await page.getByRole("switch", { name: /preview/i }).click();
  await click("Close");
  await page.locator(".desktop-tile").getByText("Preview off").waitFor();
  mark = guest.log.length;
  await page.waitForTimeout(3300);
  assert.equal(ops(mark).length, 0);
  await toggle.click();
  await page.locator(".computer img").waitFor();
  await click("Close");
  assert.equal(await field.inputValue(), "Half a thought continued");
  assert.deepEqual(errors, []);
  console.log(
    "One-click view, six widths, takeover, refused and confirmed handback, disconnection and closure passed",
  );
}
