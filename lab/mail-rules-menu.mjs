// The arrow beside Send and the email rules behind it, in a browser without a
// window: keys, focus, narrow windows, and answers that are slow or say no.
// Nothing listens on a port and nothing is sent.
// Usage: node lab/mail-rules-menu.mjs
// MAIL_SHOTS=<folder> also takes pictures.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

const dir = mkdtempSync(tmpdir() + "/mail-rules-");
let browser;
try {
  await build({
    configFile: false,
    publicDir: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      outDir: dir,
      emptyOutDir: false,
      cssCodeSplit: false,
      rollupOptions: {
        input: "lab/mail-rules-page.tsx",
        output: {
          format: "iife",
          entryFileNames: "page.js",
          assetFileNames: "page[extname]",
        },
      },
    },
  });
  writeFileSync(
    dir + "/index.html",
    `<!doctype html><html lang="en" data-appearance="dark"><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script></body></html>`,
  );
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 760, height: 800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(pathToFileURL(dir + "/index.html").href);
  const shot = async (what) => {
    const out = process.env.MAIL_SHOTS;
    if (out) await page.screenshot({ path: `${out}/rules-${what}.png` });
  };
  const arrow = page.getByRole("button", { name: "Email rules" });
  const menu = page.getByRole("menu", { name: "Email rules" });
  const approval = menu.getByRole("menuitemradio", { name: /^Needs approval/ });
  const off = menu.getByRole("menuitemradio", { name: /^Disable drafting/ });
  const trust = (who) =>
    menu.getByRole("menuitemcheckbox", { name: new RegExp("^Trust " + who) });
  const manage = menu.getByRole("menuitem", { name: /^Manage rules/ });
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const heading = dialog.getByRole("heading", {
    name: "Email drafts and recipients",
  });
  const state = () =>
    page.evaluate(() => ({
      drafting: posse.drafting,
      boxes: posse.boxes,
      sent: card.sent,
    }));
  const changes = () =>
    page.evaluate(() =>
      posse.calls.splice(0).filter((c) => c.op === "mailRule"),
    );
  const show = (more) => page.evaluate((more) => window.show(more), more);
  const set = (more) =>
    page.evaluate((more) => void Object.assign(posse, more), more);
  const focused = (what) =>
    what.evaluate((el) => el === document.activeElement);
  const checked = async (item, is) => {
    await item.and(page.locator(`[aria-checked="${is}"]`)).waitFor();
  };
  const press = (key) => page.keyboard.press(key);

  // Send and the arrow are one pill: nothing between them, straight edges where
  // they meet, and only the half that is meant looks pressed.
  const send = page.getByRole("button", { name: "Send", exact: true });
  const half = (what) =>
    what.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
      const r = el.getBoundingClientRect(),
        s = getComputedStyle(el);
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        ground: s.backgroundColor,
        inner: [
          s.borderTopLeftRadius,
          s.borderBottomLeftRadius,
          s.borderTopRightRadius,
          s.borderBottomRightRadius,
        ],
      };
    });
  const line = () =>
    arrow.evaluate(async (el) => {
      const own = () => el.getAnimations({ subtree: true });
      await Promise.all(own().map((a) => a.finished));
      return +getComputedStyle(el, "::before").opacity;
    });
  for (const look of ["light", "dark"]) {
    await page.evaluate(
      (look) => (document.documentElement.dataset.appearance = look),
      look,
    );
    await page.mouse.move(5, 5);
    const [one, two] = [await half(send), await half(arrow)];
    assert.ok(Math.abs(one.right - two.left) < 0.01, "there is a gap");
    assert.deepEqual([one.top, one.bottom], [two.top, two.bottom]);
    assert.deepEqual(one.inner.slice(2), ["0px", "0px"]);
    assert.deepEqual(two.inner.slice(0, 2), ["0px", "0px"]);
    assert.equal(one.ground, two.ground);
    const where = (await page.getByRole("button").all()).slice(0, 3);
    const places = () => Promise.all(where.map((b) => b.boundingBox()));
    const before = await places();
    // The line between them is only there while neither half stands out.
    assert.equal(await line(), 1);
    // The pointer on one half leaves the other alone.
    await send.hover();
    assert.notEqual((await half(send)).ground, one.ground);
    assert.equal((await half(arrow)).ground, two.ground);
    assert.equal(await line(), 0);
    await shot("pill-over-send-" + look);
    // It doesn’t come back for a moment on the way across, and nothing moves.
    const y = (one.top + one.bottom) / 2;
    await page.evaluate(() => {
      window.seen = [];
      const at = document.querySelector(".mail-rules-open");
      const look = () => {
        if (!window.seen) return;
        seen.push(+getComputedStyle(at, "::before").opacity);
        requestAnimationFrame(look);
      };
      look();
    });
    for (let x = one.right - 6; x <= one.right + 6; x += 0.5)
      await page.mouse.move(x, y);
    for (let x = one.right + 6; x >= one.right - 6; x -= 2)
      await page.mouse.move(x, y);
    const seen = await page.evaluate(() => {
      const all = window.seen;
      window.seen = undefined;
      return all;
    });
    assert.ok(seen.length > 3, "nothing was watched");
    assert.ok(
      seen.every((opacity) => opacity === 0),
      "the line blinked: " + seen,
    );
    assert.deepEqual(await places(), before, "a button moved");
    await page.mouse.down();
    assert.equal(await line(), 0);
    await page.mouse.move(5, 5);
    await page.mouse.up();
    assert.equal(await line(), 1);
    await arrow.hover();
    assert.equal(await line(), 0);
    await shot("pill-over-arrow-" + look);
    assert.equal((await half(send)).ground, one.ground);
    const over = (await half(arrow)).ground;
    assert.notEqual(over, two.ground);
    // The arrow in the middle of its half, and a press just outside it counts.
    const [icon, segment] = await Promise.all([
      arrow.locator("svg").boundingBox(),
      arrow.boundingBox(),
    ]);
    const off = icon.x + icon.width / 2 - (segment.x + segment.width / 2);
    assert.ok(off <= 0 && off > -2, "the arrow isn’t in the middle: " + off);
    assert.ok(segment.width >= 28 && segment.height >= 28);
    await page.mouse.click(two.right + 5, two.bottom + 3);
    await checked(approval, true);
    await page.mouse.move(5, 5);
    assert.equal((await half(send)).ground, one.ground, "Send looks pressed");
    assert.ok(
      ![two.ground, over].includes((await half(arrow)).ground),
      "the open arrow doesn’t show",
    );
    assert.equal(await line(), 0, "the line shows beside the open menu");
    await shot("pill-open-" + look);
    await press("Escape");
    assert.deepEqual(await places(), before, "a button moved");
    // The keyboard shows on one half, in front of the other.
    for (const at of [send, arrow]) {
      await at.focus();
      const ring = await at.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.outlineStyle, s.outlineWidth, s.zIndex];
      });
      assert.deepEqual(ring, ["solid", "2px", "1"]);
      assert.equal((await half(at)).ground, one.ground);
      assert.equal(await line(), 1);
      await shot(`pill-${at === send ? "send" : "arrow"}-${look}`);
    }
  }
  await show({ disabled: true });
  assert.ok((await send.isDisabled()) && (await arrow.isDisabled()));
  // There is no highlight then, so the line stays.
  await send.hover({ force: true });
  assert.equal(await line(), 1);
  await arrow.hover({ force: true });
  assert.equal(await line(), 1);
  await page.mouse.click(700, 500);
  await shot("pill-disabled");
  await show({ disabled: false });
  assert.equal((await state()).sent, 0, "the arrow sent the email");
  await changes();
  console.log("Send and the arrow are one pill with two separate halves");

  // The keyboard alone gets everywhere. It starts on what holds by default.
  await arrow.focus();
  assert.equal(await arrow.getAttribute("aria-expanded"), "false");
  await press("ArrowDown");
  await checked(approval, true);
  await checked(off, false);
  await checked(trust("ana@example.test"), false);
  assert.ok(await focused(approval));
  assert.equal(await arrow.getAttribute("aria-expanded"), "true");
  await menu.getByText("Every email waits for you to press Send.").waitFor();
  await page.getByText("Trust changes nothing until you limit Scout").waitFor();
  // The chat may scroll into place after an address warning appears.
  await arrow.evaluate((el) => {
    el.parentElement.dispatchEvent(new Event("scroll"));
  });
  assert.equal(await arrow.getAttribute("aria-expanded"), "true");
  assert.ok(await focused(approval));
  await shot("menu");
  for (const next of [off, trust("ana"), manage, approval]) {
    await press("ArrowDown");
    assert.ok(await focused(next));
  }
  await press("End");
  assert.ok(await focused(manage));
  await press("Home");
  assert.ok(await focused(approval));
  await press("ArrowUp");
  assert.ok(await focused(manage));
  for (const key of ["Escape", "Tab"]) {
    await press(key);
    await menu.waitFor({ state: "detached" });
    assert.ok(await focused(arrow));
    await press("Enter");
    await checked(approval, true);
  }
  // What holds already asks for nothing.
  await press("Enter");
  assert.deepEqual(await changes(), []);

  // Trust is one address at a time, and can be taken back right there.
  await press("ArrowDown");
  await press("ArrowDown");
  await press("Space");
  await checked(trust("ana"), true);
  assert.ok(await focused(trust("ana")));
  let [call, ...more] = await changes();
  assert.deepEqual(more, []);
  assert.deepEqual(call, {
    action: "apps",
    op: "mailRule",
    id: "one",
    do: "add",
    mailbox: "work",
    kind: "trusted",
    address: "ana@example.test",
  });
  await press("Space");
  await checked(trust("ana"), false);
  assert.equal((await changes())[0].do, "remove");

  // Drafts off and on again. The email on the card can still be sent.
  await off.click();
  await checked(off, true);
  await checked(approval, false);
  await shot("off");
  assert.equal((await state()).drafting, false);
  await approval.click();
  await checked(approval, true);
  assert.equal((await state()).drafting, true);
  await changes();
  await page.mouse.click(20, 780);
  await menu.waitFor({ state: "detached" });
  console.log("The menu worked with keys alone, and one rule at a time");

  // Everyone on the email is offered by themselves. Half an address isn't, nor
  // the same one twice, and “me” is the address of the mailbox.
  await show({
    recipients: [
      "ana@example.test",
      "Leo <LEO@example.test>",
      "leo@example.test",
      "mia@",
      "me",
      "",
    ],
  });
  await arrow.click();
  await trust("sam@work.test").waitFor();
  assert.deepEqual(
    (await menu.getByRole("menuitemcheckbox").allInnerTexts()).map((t) =>
      t.trim(),
    ),
    ["Trust ana@example.test", "Trust leo@example.test", "Trust sam@work.test"],
  );
  await show({
    recipients: [1, 2, 3, 4, 5, 6].map((i) => `p${i}@example.test`),
  });
  await menu.getByText("2 more on this email").waitFor();
  assert.equal(await menu.getByRole("menuitemcheckbox").count(), 4);
  await show({ recipients: ["ana@example.test", "leo@example.test"] });

  // The page in Settings: block, limit, change and remove. It opens right at
  // the rules, with the mailbox of this email.
  await manage.click();
  await dialog.waitFor();
  await menu.waitFor({ state: "detached" });
  assert.ok(await focused(heading));
  assert.equal(
    await dialog
      .getByRole("combobox", { name: "Mailbox", exact: true })
      .inputValue(),
    "work",
  );
  await dialog.getByText("No rule here sends anything.").waitFor();
  assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
  await dialog.getByRole("button", { name: "Block leo@example.test" }).click();
  const leo = dialog.getByRole("button", { name: "Edit leo@example.test" });
  await leo.waitFor();
  assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
  // It is only ticked once Posse has saved it, and keeps the keyboard.
  const limit = dialog.getByLabel("Only trusted people");
  await limit.focus();
  await press("Space");
  await dialog.locator(":checked:focus").waitFor();
  assert.ok(await focused(limit));
  await dialog.getByText("Nobody is trusted yet").waitFor();
  await shot("page");
  const box = dialog.getByLabel(/^(Add one address|Change )/);
  const kind = dialog.getByLabel("Rule", { exact: true });
  await box.fill("mia@example.test");
  await press("Enter");
  const mia = dialog.getByRole("button", { name: "Edit mia@example.test" });
  await mia.waitFor();
  assert.equal(await box.inputValue(), "");
  await dialog
    .getByText("Nobody is trusted yet")
    .waitFor({ state: "detached" });
  // Editing starts with what is there, and a new kind counts for that one only.
  await mia.click();
  assert.ok(await focused(box));
  assert.equal(await box.inputValue(), "mia@example.test");
  await box.fill("max@example.test");
  await kind.selectOption("blocked");
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog.getByRole("button", { name: "Edit max@example.test" }).waitFor();
  assert.deepEqual(
    (await state()).boxes.work.rules.map((r) => [r.kind, r.address]),
    [
      ["blocked", "leo@example.test"],
      ["blocked", "max@example.test"],
    ],
  );
  assert.deepEqual((await state()).boxes.home, { only: false, rules: [] });
  // A refusal is said, and what was typed stays.
  await box.fill("leo@example.test");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByRole("alert").getByText("Already in the list.").waitFor();
  assert.equal(await box.inputValue(), "leo@example.test");
  await dialog.getByRole("button", { name: "Remove max@example.test" }).click();
  await dialog
    .getByRole("button", { name: "Edit max@example.test" })
    .waitFor({ state: "detached" });
  assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
  // Escape gives up a change first, and only then closes.
  await leo.click();
  assert.equal(await box.inputValue(), "leo@example.test");
  await press("Escape");
  assert.equal(await box.inputValue(), "");
  await press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await focused(arrow));
  await arrow.click();
  await menu
    .getByRole("menuitem", { name: /leo@example.test is blocked/ })
    .waitFor();
  await page
    .getByText("Only trusted people can get email from Scout")
    .waitFor();
  await shot("blocked");
  await press("Escape");
  console.log("Rules were added, changed, refused and removed in Settings");

  // Trouble is said, and nothing looks saved that isn't.
  await set({ gone: true });
  await arrow.click();
  await page.getByRole("alert").getByText("Couldn’t reach Posse").waitFor();
  assert.ok(await focused(page.locator(".mail-rules-menu")));
  await set({ gone: false });
  await page.getByRole("button", { name: "Try again" }).click();
  await checked(trust("ana"), false);
  await set({ refuse: "This changed somewhere else." });
  await trust("ana").click();
  await page
    .getByRole("alert")
    .getByText("This changed somewhere else.")
    .waitFor();
  await checked(trust("ana"), false);
  await set({ refuse: "" });
  // A double click is one change.
  await changes();
  await set({ slow: 200 });
  await trust("ana").dblclick();
  await checked(trust("ana"), true);
  assert.equal((await changes()).length, 1);
  // An answer that comes after the menu closed changes nothing on screen.
  await press("Escape");
  await arrow.click();
  await press("Escape");
  await page.waitForTimeout(300);
  assert.equal(await menu.count(), 0);
  await set({ slow: 0 });
  // The email moved to another mailbox, which has rules of its own.
  await set({ mailbox: "home" });
  await arrow.click();
  await checked(trust("ana"), false);
  await set({ mailbox: null });
  await press("Escape");
  await arrow.click();
  await page.getByText("Connect one first.").waitFor();
  assert.equal(await menu.getByRole("menuitemcheckbox").count(), 0);
  // It can't be used while the card is on its way out.
  await show({ disabled: true });
  await menu.waitFor({ state: "detached" });
  assert.ok(await arrow.isDisabled());
  await show({ disabled: false });
  await set({ mailbox: "work" });
  console.log("Slow, missing and refused answers were told apart");

  // It fits on a phone, near every edge, and on white.
  for (const [width, height] of [
    [390, 700],
    [320, 420],
  ])
    for (const look of ["light", "dark"]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        (look) => (document.documentElement.dataset.appearance = look),
        look,
      );
      await show({
        recipients: ["a".repeat(60) + "@" + "long.".repeat(20) + "test"],
      });
      await arrow.click();
      await menu.getByRole("menuitemcheckbox").waitFor();
      const inside = (what) =>
        what.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.left >= 0 &&
            r.right <= innerWidth &&
            r.top >= 0 &&
            r.bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth
          );
        });
      assert.ok(
        await inside(page.locator(".mail-rules-menu")),
        "menu " + width,
      );
      await shot(`menu-${width}-${look}`);
      await manage.click();
      await box.waitFor();
      assert.ok(await inside(dialog), "page " + width);
      await shot(`page-${width}-${look}`);
      await press("Escape");
      await dialog.waitFor({ state: "detached" });
    }
  assert.equal((await state()).sent, 0, "a rule sent the email");
  assert.deepEqual(errors, []);
  console.log("It fits in narrow windows, and nothing but Send sends");
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
