// A reply while it is being written, from the built window with a controller
// that only exists inside the page. Nothing listens on a port.
//   npm run build && node --import tsx lab/growing-reply.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const browser = await chromium.launch();
const user = { seq: 10, kind: "user", run: "r1", value: "Go on" };
let seq = 10;
const says = (value) => ({ seq: ++seq, kind: "text", run: "r1", value });
const running = () => {
  const state = workspace([bot("main", "Chief")], { events: { main: [user] } });
  state.counts.current.main = "running";
  state.counts.activeRuns.main = "r1";
  return state;
};
const push = (page, ...rows) =>
  page.evaluate((rows) => window.mock.push("main", rows), rows);
const start = [
  "First, see [the guide](https://example.com/guide) and **this**.\n\n",
  '```chart\n[{"label":"One","value":1},{"label":"Two","value":2}]\n```\n\n',
  "- a\n- b\n\n",
].join("");
const more = Array.from(
  { length: 60 },
  (_, i) => `Part ${i} has *some* words and \`code\`${i % 6 ? " " : ".\n\n"}`,
);
const looks = (page) =>
  page.locator(".turn .rich-text").evaluate((e) => e.innerHTML);
try {
  // What is finished stays the very same on the page, with what someone did.
  const page = await openPage(browser, running());
  await page.locator(".turn .mine").waitFor();
  await push(page, says(start), says("Then "));
  await page.locator(".rich-text a").waitFor();
  await page.getByRole("button", { name: "Show values" }).click();
  await page.evaluate(() => {
    window.link = document.querySelector(".rich-text a");
    link.focus();
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(".rich-text strong"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  for (const part of more) await push(page, says(part));
  await page.getByText("Part 59").waitFor();
  assert.deepEqual(
    await page.evaluate(() => ({
      same: link === document.querySelector(".rich-text a"),
      focused: link === document.activeElement,
      selected: String(getSelection()),
    })),
    { same: true, focused: true, selected: "this" },
  );
  await page.getByRole("button", { name: "Show chart" }).click();
  // A link explained at the very end reaches back over what was finished.
  await push(
    page,
    says("\n\nAlso [here].\n\nLast.\n\n[here]: https://example.com/here"),
    { seq: ++seq, kind: "done", run: "r1", value: "completed" },
  );
  await page.locator('.rich-text a[href$="/here"]').waitFor();
  const grown = await looks(page);
  const events = await page.evaluate(() => window.mock.events.main);
  // Opened afterwards, the same reply is read in one go.
  const later = workspace([bot("main", "Chief")], { events: { main: events } });
  const again = await openPage(browser, later);
  await again.locator('.rich-text a[href$="/here"]').waitFor();
  assert.equal(grown, await looks(again));
  assert.deepEqual([...page.problems, ...again.problems], []);
  await page.context().close();
  await again.context().close();
  console.log("Finished parts of a reply stay as they are");

  // Someone reading further up is not moved by what arrives below.
  const reader = await openPage(browser, running());
  await reader.locator(".turn .mine").waitFor();
  await push(reader, says("A line to read.\n\n".repeat(80)));
  await reader.waitForFunction(
    () => document.querySelectorAll(".rich-text p").length > 70,
  );
  const pane = reader.locator(".direct article");
  await pane.hover();
  await reader.mouse.wheel(0, -900);
  await reader.waitForTimeout(400);
  const place = await pane.evaluate((e) => e.scrollTop);
  for (const part of more) await push(reader, says(part));
  await reader.getByText("Part 59").waitFor({ state: "attached" });
  assert(Math.abs((await pane.evaluate((e) => e.scrollTop)) - place) < 1);
  // And typing isn't lost meanwhile.
  await reader.locator(".composer textarea").pressSequentially("Hello there");
  assert.equal(
    await reader.locator(".composer textarea").inputValue(),
    "Hello there",
  );
  assert.deepEqual(reader.problems, []);
  await reader.context().close();
  console.log("Reading and typing go on while a reply arrives");

  // A hidden window draws words a few times a second, and the rest at once.
  const hidden = await openPage(browser, running(), {
    before: () => {
      let away = false;
      Object.defineProperty(document, "hidden", { get: () => away });
      Object.defineProperty(document, "visibilityState", {
        get: () => (away ? "hidden" : "visible"),
      });
      window.away = (value) => {
        away = value;
        document.dispatchEvent(new Event("visibilitychange"));
      };
    },
  });
  await hidden.locator(".turn .mine").waitFor();
  await push(hidden, says("Begin.\n\n"), says("x"));
  await hidden.locator(".rich-text").waitFor();
  const arrive = (count) =>
    hidden.evaluate(
      async ([rows]) => {
        const reply = document.querySelector(".turn .rich-text");
        let drawn = 0;
        const seen = new MutationObserver(() => drawn++);
        seen.observe(reply, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        const at = performance.now();
        for (const row of rows) {
          window.mock.push("main", [row]);
          await new Promise((ok) => setTimeout(ok, 25));
        }
        const spent = performance.now() - at;
        seen.disconnect();
        return { drawn, spent };
      },
      [Array.from({ length: count }, () => says("word "))],
    );
  const open = await arrive(40);
  assert(open.drawn >= 30, `${open.drawn} of 40 drawn in an open window`);
  await hidden.evaluate(() => window.away(true));
  const covered = await arrive(40);
  const most = Math.ceil(covered.spent / 200) + 1;
  assert(covered.drawn > 1 && covered.drawn <= most, `${covered.drawn} drawn`);
  // Coming back shows everything there is, without waiting.
  await push(hidden, says("one "), says("BACK"));
  await hidden.evaluate(
    () =>
      new Promise((ok) => {
        window.away(false);
        setTimeout(ok, 60);
      }),
  );
  assert.match(await hidden.locator(".turn .rich-text").innerText(), /BACK$/);
  // The end is never late, and brings the last words along.
  await hidden.evaluate(() => window.away(true));
  await push(hidden, says(" and"));
  await push(hidden, says(" the end."));
  await push(hidden, {
    seq: ++seq,
    kind: "done",
    run: "r1",
    value: "completed",
  });
  await hidden.waitForTimeout(60);
  assert.match(
    await hidden.locator(".turn .rich-text").innerText(),
    /BACK and the end\.$/,
  );
  assert.equal(
    await hidden.locator(".response-actions").last().getAttribute("inert"),
    null,
  );
  assert.deepEqual(hidden.problems, []);
  await hidden.context().close();
  console.log(
    `Hidden, 40 pieces were drawn ${covered.drawn} times instead of ${open.drawn}`,
  );

  // Faces asleep: one animation for each letter, which ends where it can be
  // read. Nothing moves for someone who asked for less motion.
  for (const still of [false, true]) {
    const nap = await openPage(
      browser,
      workspace([
        bot("main", "Chief"),
        bot("a", "Ann"),
        bot("b", "Ben", { avatar: 16 }),
      ]),
      {
        still,
        before: () => {
          const wait = window.setTimeout;
          window.setTimeout = (run, ms, ...rest) =>
            wait(run, ms === 180000 ? 300 : ms, ...rest);
        },
      },
    );
    await nap.locator(".composer").waitFor();
    if (still) {
      await nap.waitForTimeout(900);
      assert.equal(await nap.locator(".snore").count(), 0);
      assert.equal(
        await nap.evaluate(() => document.getAnimations().length),
        0,
      );
    } else {
      await nap.locator(".row .snore").first().waitFor({ state: "attached" });
      const letters = await nap.evaluate(() =>
        [...document.querySelectorAll(".row .snore i")].map((i) => {
          const all = i.getAnimations();
          for (const a of all) a.finish();
          return [all.length, getComputedStyle(i).opacity];
        }),
      );
      assert(letters.length >= 4);
      for (const letter of letters) assert.deepEqual(letter, [1, "1"]);
      await nap.keyboard.press("Shift");
      await nap.waitForFunction(() => !document.querySelector(".snore"));
    }
    assert.deepEqual(nap.problems, []);
    await nap.context().close();
  }
  console.log("Sleeping faces settle, and stay still under reduced motion");
} finally {
  await browser.close();
}
