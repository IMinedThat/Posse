// Point and chat in the built window, with a controller that only exists in the
// page. Portless and hidden. Run npm run build first.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const rows = Array.from({ length: 24 }, (_, i) => {
  const run = "r" + i,
    seq = 10 + i * 4;
  return [
    { seq, kind: "user", run, value: "Question " + i },
    { seq: seq + 1, kind: "text", run, value: "Made up answer. ".repeat(20) },
    { seq: seq + 2, kind: "done", run, value: "" },
  ];
}).flat();
const browser = await chromium.launch({ headless: true });
try {
  const page = await openPage(
    browser,
    workspace([bot("a", "Sol", { private_display: "a" }), bot("b", "Luna")], {
      events: { a: rows },
    }),
    {
      // Posse's own address has this. The made-up one here doesn't.
      before: () => {
        crypto.randomUUID ??= () =>
          "00000000-0000-4000-8000-" +
          String(Math.random()).slice(2, 14).padEnd(12, "0");
      },
    },
  );
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 680;
    const pen = canvas.getContext("2d");
    pen.fillStyle = "#cde";
    pen.fillRect(0, 0, 1024, 680);
    const value = canvas.toDataURL("image/jpeg").split(",")[1];
    const before = window.fetch;
    window.fetch = async (input, init = {}) => {
      const path = new URL(String(input), location.href).pathname;
      if (!["/computer", "/upload", "/send"].includes(path))
        return before(input, init);
      const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
      window.mock.calls.push({ path, body });
      return Response.json(
        path === "/computer"
          ? { value, mode: "view" }
          : { id: "00000000-0000-4000-8000-000000000001" },
      );
    };
  });
  const calls = (path) =>
    page.evaluate((p) => window.mock.calls.filter((c) => c.path === p), path);
  const composer = page.locator(".composer textarea");
  await composer.fill("Half a thought");
  await page.locator(".turn").last().waitFor();
  const pane = page.locator(".direct article");
  await pane.hover();
  await page.mouse.wheel(0, -700);
  await page.waitForTimeout(300);
  const top = () => pane.evaluate((e) => Math.round(e.scrollTop));
  const start = await top();
  assert.ok(start > 0);
  const asks = page.getByLabel("Question for Sol");
  const open = async () => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    await page.locator(".point-ask[data-placed=true]").waitFor();
  };
  const unchanged = async (what) => {
    assert.equal(await composer.inputValue(), "Half a thought", what);
    assert.equal(
      await page.locator(".direct .chat-name b").innerText(),
      "Sol",
      what,
    );
    assert.ok(Math.abs((await top()) - start) < 2, what);
  };
  // What the window itself asked for before, such as which computers there are.
  const earlier = (await calls("/computer")).length;
  await open();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("why");
  await page.keyboard.press("Escape");
  await page.locator(".point-ring").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await asks.waitFor({ state: "detached" });
  await unchanged("after cancelling");
  assert.equal((await calls("/upload")).length, 0);
  assert.equal((await calls("/send")).length, 0);
  // Opening never starts the computer, takes control or shares a screen.
  assert.deepEqual(
    (await calls("/computer")).slice(earlier).map((c) => c.body.op),
    ["preview"],
  );
  await open();
  assert.equal(await asks.inputValue(), "why");
  const box = await page.locator(".point-stage").boundingBox();
  await page.mouse.click(box.x + 90, box.y + 70);
  await page.waitForFunction(
    () => !document.querySelector(".point-send").disabled,
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    window.mock.calls.some((c) => c.path === "/send"),
  );
  const [{ body }] = await calls("/send");
  assert.match(body.text, /^why\n\nThe ring/);
  assert.equal(body.attachments.length, 1);
  assert.equal((await calls("/send")).length, 1);
  assert.equal(await composer.inputValue(), "Half a thought");
  assert.deepEqual(page.problems, []);
  console.log("window passed");
} finally {
  await browser.close();
}
