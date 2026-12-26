// Point and chat on the whole screen: the built window and the built layer,
// joined by a stand-in for the Mac part (src-tauri/src/point.rs). The screen is
// drawn here. Portless and hidden: nothing is captured, minimized or shown.
// Run npm run build first. SHOTS=<folder> keeps pictures of the drawn screen.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const shots = process.env.SHOTS;
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
};
const browser = await chromium.launch({ headless: true });
// Runs in both pages, before anything of Posse.
const inside = () => {
  crypto.randomUUID ??= () =>
    "00000000-0000-4000-8000-" +
    String(Math.random()).slice(2, 14).padEnd(12, "0");
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      if (!command.startsWith("point_")) return "on";
      const answer = await window.mac(command, args ?? {});
      if (answer?.problem) throw answer.problem;
      return answer?.value;
    },
  };
};
const say = (page, word) =>
  page.evaluate(
    (detail) =>
      window.dispatchEvent(new CustomEvent("posse-point", { detail })),
    word,
  );
// What stands on the drawn screen: another app with some text in it, a made-up
// calendar with one event, and a field with a password.
const event = { x: 1000, y: 200, w: 160, h: 60 },
  day = { x: 990, y: 90, w: 180, h: 520 },
  secret = { x: 400, y: 400, w: 200, h: 30 },
  article = { x: 160, y: 90, w: 760, h: 520 };
const box = ({ x, y, w, h }, look) =>
  `<div style="position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${w}px;height:${h}px;${look}">`;
const drawing =
  `<body style="margin:0;background:#3a6ea5;font:17px sans-serif">` +
  box(article, "background:#fff;border-radius:12px;padding:28px") +
  `<b>Made-up article</b><p style="width:520px;all:unset;display:block;margin-top:17px">The lighthouse at Punta Falsa was built in 1887 and never lit.</p></div>` +
  box(secret, "background:#00ff00") +
  "</div>" +
  box(day, "background:#eee") +
  "</div>" +
  box(event, "background:#ff0000;color:#fff;font-size:13px") +
  "Dentist</div>";
const share = ({ x, y, w, h }) => ({
  x: x / 1280,
  y: y / 800,
  w: w / 1280,
  h: h / 800,
});
// What Accessibility would say, or only the window without it.
const things = [
  {
    ...secret,
    app: 7,
    owner: "Made up",
    name: "",
    kind: "secure text field",
    secure: true,
  },
  { ...event, app: 8, owner: "Calendar", name: "Dentist", kind: "group" },
  { ...day, app: 8, owner: "Calendar", name: "Wednesday", kind: "group" },
  { ...article, app: 7, owner: "Made up", name: "", kind: "text" },
];
const holds = (a, x, y) =>
  x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h;
const under = (x, y, exact) => {
  const thing = things.find((t) => holds(t, x * 1280, y * 800));
  if (!thing) return null;
  const { x: _x, y: _y, w: _w, h: _h, ...about } = thing;
  const app = thing.app === 8 ? day : article;
  return exact
    ? { secure: false, window: false, exact, ...about, area: share(thing) }
    : {
        ...about,
        name: "",
        kind: "",
        secure: false,
        window: true,
        exact,
        area: share(app),
      };
};
const sign =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" rx="2" fill="#e33"/></svg>`,
  ).toString("base64");

async function start({
  allowed = true,
  theme = "dark",
  exact = true,
  // Straight to asking on the screen, which is the second way to point.
  ask = true,
  dense = 1,
} = {}) {
  const mac = {
    calls: [],
    allowed,
    exact,
    layer: undefined,
    broken: false,
    main: undefined,
  };
  const painter = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: dense,
  });
  await painter.setContent(drawing);
  const seen = (
    await painter.screenshot({ type: "jpeg", quality: 92 })
  ).toString("base64");
  await painter.close();
  const closed = async () => {
    const layer = mac.layer;
    mac.layer = undefined;
    if (!layer) return;
    await say(mac.main, { kind: "closed" });
    void layer.close();
  };
  mac.closed = closed;
  const command = (from) => async (name, args) => {
    mac.calls.push(
      [name, args.room ?? args.message?.kind ?? ""].join(":").replace(/:$/, ""),
    );
    if (name === "point_access") {
      if (args.ask) mac.asked = true;
      return { value: mac.allowed ? "on" : "off" };
    }
    if (name === "point_open") {
      if (mac.failing) return { problem: "Made-up failure." };
      mac.setup = args.setup;
      void openLayer(args.setup);
    }
    if (name === "point_still")
      return mac.broken
        ? { problem: "macOS didn’t let Posse see the screen." }
        : { value: "data:image/jpeg;base64," + seen };
    if (name === "point_under") {
      if (mac.slow) await new Promise((done) => setTimeout(done, mac.slow));
      return { value: under(args.x, args.y, mac.exact) };
    }
    if (name === "point_icon") return { value: sign };
    if (name === "point_private")
      return {
        value: things.filter((t) => t.secure && mac.exact).map(share),
      };
    if (name === "point_exact") {
      if (args.ask) mac.askedExact = true;
      return { value: mac.exact };
    }
    if (name === "point_tell") {
      if (from === "layer" && args.message.kind === "ask")
        mac.asking = args.message;
      const to = from === "layer" ? mac.main : mac.layer;
      if (to) await say(to, args.message).catch(() => {});
    }
    if (name === "point_close") setTimeout(closed, 10);
    return {};
  };
  async function openLayer(setup) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    page.setDefaultTimeout(5000);
    page.problems = [];
    page.on("pageerror", (e) => page.problems.push(e.message));
    await page.route("**/*", (route) => {
      const { pathname } = new URL(route.request().url());
      const file = join("dist", normalize(pathname));
      return route.fulfill({
        contentType: types[extname(file)] ?? "application/octet-stream",
        body: readFileSync(file),
      });
    });
    await page.exposeFunction("mac", command("layer"));
    await page.addInitScript(inside);
    await page.addInitScript((value) => {
      window.possePoint = value;
      window.requests = [];
      window.fetch = async (input, init = {}) => {
        const path = new URL(String(input), location.href).pathname;
        window.requests.push(path);
        window.bearer = init.headers.authorization;
        if (path === "/upload") {
          const image = await createImageBitmap(init.body);
          window.uploaded = [image.width, image.height];
        }
        if (window.hold) await new Promise((done) => (window.release = done));
        return Response.json({ id: "00000000-0000-4000-8000-000000000001" });
      };
    }, setup);
    // The same script that src-tauri/src/point.rs runs there.
    await page.addInitScript({ path: "src-tauri/src/point.js" });
    mac.layer = page;
    await page.goto("http://posse.invalid/assets/point-layer.js#synthetic-key");
  }
  mac.main = await openPage(
    browser,
    workspace(
      [bot("a", "Sol", { private_display: "a" }), bot("b", "Luna")],
      {},
    ),
    { before: inside, dark: theme === "dark" },
  );
  await mac.main.exposeFunction("mac", command("main"));
  await mac.main.evaluate(() => {
    const before = window.fetch;
    window.fetch = async (input, init = {}) => {
      const { pathname: path, searchParams } = new URL(
        String(input),
        location.href,
      );
      if (!["/upload", "/send", "/cancelled"].includes(path))
        return before(input, init);
      if (path === "/upload") {
        const image = await createImageBitmap(init.body);
        const pen = Object.assign(document.createElement("canvas"), {
          width: image.width,
          height: image.height,
        }).getContext("2d");
        pen.drawImage(image, 0, 0);
        const at = (x, y) => [...pen.getImageData(x, y, 1, 1).data.slice(0, 3)];
        window.got = {
          name: searchParams.get("name"),
          size: [image.width, image.height],
          corners: [at(1, 1), at(image.width - 2, image.height - 2)],
          middle: at(
            Math.round(image.width * window.probe[0]),
            Math.round(image.height * window.probe[1]),
          ),
        };
      }
      window.mock.calls.push({
        path,
        body: typeof init.body === "string" ? JSON.parse(init.body) : {},
      });
      return Response.json({
        id: "00000000-0000-4000-8000-000000000002",
        name: searchParams.get("name"),
        picture: true,
        type: "image/png",
        body: "",
        size: 9,
        warnings: [],
      });
    };
  });
  await mac.main.evaluate(() => (window.probe = [0.5, 0.5]));
  await mac.main.locator(".composer textarea").fill("Half a thought");
  mac.press = () => mac.main.keyboard.press("ControlOrMeta+Shift+P");
  mac.up = async () => {
    for (let i = 0; i < 100 && !mac.layer; i++)
      await mac.main.waitForTimeout(30);
    assert.ok(mac.layer, "the layer opens");
    await mac.layer.locator(".point-pick[data-up]").waitFor();
    if (!ask) {
      await mac.layer.waitForFunction(() =>
        document.activeElement.matches(".point-aim"),
      );
      return mac.layer;
    }
    await mac.layer.getByRole("button", { name: "Ask here" }).click();
    await mac.layer.locator(".point-screen[data-up]").waitFor();
    await mac.layer.locator(".point-ask[data-placed=true]").waitFor();
    // It has the keyboard as soon as it is on the screen.
    await mac.layer.waitForFunction(() =>
      document.activeElement.matches(".point-stage"),
    );
    return mac.layer;
  };
  mac.gone = async () => {
    for (let i = 0; i < 100 && mac.layer; i++)
      await mac.main.waitForTimeout(30);
    assert.ok(!mac.layer, "the layer closes");
    await mac.main.locator("[role=dialog]").waitFor({ state: "detached" });
  };
  mac.sent = () =>
    mac.main.evaluate(() =>
      window.mock.calls.filter((c) => c.path === "/send").map((c) => c.body),
    );
  mac.took = () => mac.calls.filter((c) => c === "point_still").length;
  mac.shot = async (name) => {
    if (!shots) return;
    // The screen shows through, as it would on a Mac.
    await mac.layer.evaluate(
      (html) => {
        const under = document.createElement("div");
        under.innerHTML = html;
        under.style.cssText =
          "position:fixed;inset:0;z-index:-1;background:#3a6ea5;font:17px sans-serif;color:#000";
        document.body.append(under);
      },
      drawing.replace(/^<body[^>]*>/, ""),
    );
    await mac.layer.screenshot({ path: `${shots}/${name}-${theme}.png` });
    await mac.layer.evaluate(() => document.body.lastElementChild.remove());
  };
  return mac;
}
const ready = (page) =>
  page.waitForFunction(() => !document.querySelector(".point-send").disabled);

const composer = (mac) => mac.main.locator(".composer textarea");
const checks = {
  // The way in the owner's recording: outline, click, back in the chat.
  async "pick one thing and return to the chat"() {
    const mac = await start({ ask: false, dense: 2 });
    await mac.press();
    const layer = await mac.up();
    assert.equal(await layer.locator(".point-ask, textarea").count(), 0);
    const outline = async (thing) => {
      await layer.waitForFunction(({ x, y, w, h }) => {
        const r = document.querySelector(".point-hit")?.getBoundingClientRect();
        return (
          r &&
          [r.x - x, r.y - y, r.width - w, r.height - h].every(
            (d) => Math.abs(d) < 1,
          )
        );
      }, thing);
    };
    // The day first, and then only the event in it.
    await layer.mouse.move(1080, 500);
    await outline(day);
    await layer.mouse.move(1080, 230, { steps: 6 });
    await outline(event);
    const tag = layer.locator(".point-tag[data-placed=true]");
    assert.match(
      await tag.innerText(),
      /^Calendar · Dentist\s+Click to add · Esc to cancel$/,
    );
    await tag.locator("img").waitFor();
    await mac.shot("pick-event");
    // Pointing takes nothing and tells nobody.
    assert.equal(mac.took(), 0);
    assert.deepEqual(await layer.evaluate(() => window.requests), []);
    await layer.mouse.click(1080, 230);
    await mac.gone();
    assert.equal(mac.took(), 1);
    // Its page goes too. The stand-in closes it a moment after saying so.
    if (!layer.isClosed()) await layer.waitForEvent("close");
    const chip = mac.main.locator(".point-chip");
    await chip.waitFor();
    assert.match(await chip.innerText(), /^Dentist\s*Calendar/);
    // The picture itself is on it, and the icon of its app.
    assert.equal(await chip.locator("summary img").count(), 2);
    assert.equal(
      await chip.locator(".point-look").evaluate((i) => i.naturalWidth),
      event.w * 2,
    );
    const got = await mac.main.evaluate(() => window.got);
    assert.equal(got.name, "Dentist in Calendar.png");
    // The event at the full sharpness of the screen, and nothing around it.
    assert.deepEqual(got.size, [event.w * 2, event.h * 2]);
    for (const [r, g, b] of got.corners)
      assert.ok(r > 230 && g < 30 && b < 30, String([r, g, b]));
    // The draft is as it was, the keyboard is in it, and nothing went out.
    assert.equal(await composer(mac).inputValue(), "Half a thought");
    await mac.main.waitForFunction(
      () =>
        document.activeElement.matches(".composer textarea") &&
        document.activeElement.selectionStart === "Half a thought".length,
    );
    assert.deepEqual(await mac.sent(), []);
    if (shots)
      await mac.main.screenshot({ path: shots + "/pick-chip-dark.png" });
    await mac.main.keyboard.type(", move it?");
    await mac.main.keyboard.press("Enter");
    await mac.main.waitForFunction(() =>
      window.mock.calls.some((c) => c.path === "/send"),
    );
    const [sent] = await mac.sent();
    assert.equal(sent.text, "Half a thought, move it?");
    assert.equal(sent.attachments.length, 1);
    await chip.waitFor({ state: "detached" });
    assert.deepEqual(mac.main.problems, []);
  },
  async "send only what was picked, or take it out again"() {
    const mac = await start({ ask: false, theme: "light" });
    await composer(mac).fill("");
    await mac.press();
    const layer = await mac.up();
    // With the keys alone.
    await layer.keyboard.press("ArrowRight");
    for (let i = 0; i < 16; i++) await layer.keyboard.press("ArrowRight");
    for (let i = 0; i < 7; i++) await layer.keyboard.press("ArrowUp");
    await layer.locator(".point-tag", { hasText: "Dentist" }).waitFor();
    await mac.shot("pick-keys");
    await layer.keyboard.press("Enter");
    await mac.gone();
    const chip = mac.main.locator(".point-chip");
    await chip.waitFor();
    assert.equal(
      await composer(mac).getAttribute("placeholder"),
      "Add a message, or hit send",
    );
    if (shots)
      await mac.main.screenshot({ path: shots + "/pick-chip-light.png" });
    await chip.locator("summary").click();
    await chip.getByText("Your bot gets this name and this picture.").waitFor();
    await mac.main.getByRole("button", { name: "Remove Dentist" }).click();
    await chip.waitFor({ state: "detached" });
    // The keys go back to the message and not nowhere.
    assert.ok(
      await mac.main.evaluate(() =>
        document.activeElement.matches(".composer textarea"),
      ),
    );
    assert.notEqual(
      await composer(mac).getAttribute("placeholder"),
      "Add a message, or hit send",
    );
    await mac.press();
    await (await mac.up()).mouse.click(1080, 230);
    await mac.gone();
    await chip.waitFor();
    assert.deepEqual(await mac.sent(), []);
    await mac.main.getByRole("button", { name: "Send", exact: true }).click();
    await mac.main.waitForFunction(() =>
      window.mock.calls.some((c) => c.path === "/send"),
    );
    const [sent] = await mac.sent();
    assert.equal(sent.text, "Here’s “Dentist” in Calendar.");
    assert.equal(sent.attachments.length, 1);
  },
  async "passwords stay out, and a drag takes an area"() {
    const mac = await start({ ask: false });
    await mac.press();
    const layer = await mac.up();
    await layer.mouse.click(500, 415);
    await layer.getByText("Posse doesn’t take password fields.").waitFor();
    assert.equal(mac.took(), 0);
    await layer.mouse.click(1240, 700);
    await layer
      .getByText("Nothing to add here. Drag around it instead.")
      .waitFor();
    assert.equal(mac.took(), 0);
    // Escape in the middle of a drag leaves everything open.
    await layer.mouse.move(200, 380);
    await layer.mouse.down();
    await layer.mouse.move(700, 450, { steps: 4 });
    await layer.locator(".point-hit").waitFor();
    await layer.keyboard.press("Escape");
    await layer.mouse.up();
    assert.ok(mac.layer && !mac.took());
    await layer.mouse.move(200, 380);
    await layer.mouse.down();
    await layer.mouse.move(800, 450, { steps: 4 });
    await layer.mouse.up();
    await mac.gone();
    await mac.main
      .locator(".point-chip", { hasText: "Selected area" })
      .waitFor();
    const got = await mac.main.evaluate(() => window.got);
    assert.deepEqual(got.size, [600, 70]);
    // The green password field is in the middle, painted over.
    assert.deepEqual(got.middle, [17, 17, 17]);
    assert.deepEqual(await mac.sent(), []);
  },
  async "without Accessibility it outlines windows"() {
    const mac = await start({ ask: false, exact: false });
    await mac.press();
    let layer = await mac.up();
    await layer.mouse.move(1080, 230);
    await layer.locator(".point-tag", { hasText: "Calendar" }).waitFor();
    assert.ok(
      !(await layer.locator(".point-tag").innerText()).includes("Dentist"),
    );
    await mac.shot("pick-window");
    // Nothing asks macOS before a press on the button that explains it.
    await layer.getByRole("button", { name: "Outline single items" }).click();
    await layer.getByText("It doesn’t read what’s typed in fields.").waitFor();
    assert.ok(!mac.askedExact);
    await layer.getByRole("button", { name: "Allow in macOS" }).click();
    await layer.getByText("Turn on Posse under Accessibility first.").waitFor();
    assert.ok(mac.askedExact && mac.calls.includes("point_room:bar"));
    // Coming back without it says what still works.
    await layer.getByRole("button", { name: "Point", exact: true }).click();
    await layer.getByText("macOS hasn’t turned it on").waitFor();
    await layer.getByRole("button", { name: "Outline single items" }).click();
    await layer.getByRole("button", { name: "Allow in macOS" }).click();
    mac.exact = true;
    await layer.getByText("That’s on. Point at something.").waitFor();
    await layer.getByRole("button", { name: "Point", exact: true }).click();
    await layer.locator(".point-pick[data-up]").waitFor();
    await layer.mouse.move(1081, 231);
    await layer.locator(".point-tag", { hasText: "Dentist" }).waitFor();
    assert.equal(
      await layer.getByRole("button", { name: "Outline single items" }).count(),
      0,
    );
    mac.exact = false;
    await layer.mouse.click(1080, 230);
    await mac.gone();
    await mac.main
      .locator(".point-chip", { hasText: "Calendar window" })
      .waitFor();
  },
  async "cancel at any moment, and a refused picture"() {
    const mac = await start({ ask: false });
    await mac.press();
    let layer = await mac.up();
    // While it looks and takes the picture.
    mac.slow = 400;
    await layer.mouse.click(1080, 230);
    await layer.keyboard.press("Escape");
    mac.slow = 0;
    await layer.waitForTimeout(600);
    assert.ok(mac.layer);
    assert.equal(mac.took(), 0);
    mac.broken = true;
    await layer.mouse.click(1080, 230);
    await layer.getByText("macOS didn’t let Posse see the screen.").waitFor();
    assert.equal(
      mac.calls.findLast((c) => c.startsWith("point_room")),
      "point_room:screen",
    );
    await layer.keyboard.press("Escape");
    await mac.gone();
    assert.equal(await mac.main.locator(".point-chip").count(), 0);
    assert.equal(await composer(mac).inputValue(), "Half a thought");
    await mac.main.waitForFunction(() =>
      document.activeElement.matches(".composer textarea"),
    );
    assert.deepEqual(await mac.sent(), []);
  },
  async "a drag says what it takes, also at the edge"() {
    const mac = await start({ ask: false });
    await mac.press();
    const layer = await mac.up();
    await layer.mouse.move(1130, 20);
    await layer.mouse.down();
    await layer.mouse.move(1279, 300, { steps: 4 });
    const words = layer.locator(".point-hit b");
    assert.equal(await words.innerText(), "Only this part · Let go to add");
    const { x, y, width } = await words.boundingBox();
    assert.ok(x >= 0 && y >= 0 && x + width <= 1280, `${x} ${y} ${width}`);
    await mac.shot("pick-drag");
    // Past the edge it still ends where the screen does.
    await layer.mouse.move(1600, 300);
    await layer.mouse.up();
    await mac.gone();
    await mac.main.locator(".point-chip").waitFor();
    const got = await mac.main.evaluate(() => window.got);
    assert.deepEqual(got.size, [150, 280]);
  },
  // Another display, or this one at another size: what was outlined there is
  // not what is here.
  async "the screen changes while pointing"() {
    const mac = await start({ ask: false });
    await mac.press();
    const layer = await mac.up();
    const edges = { top: 32, right: 0, bottom: 0, left: 0 };
    await say(layer, { kind: "edges", edges });
    await layer.mouse.move(1080, 230);
    await layer.locator(".point-tag", { hasText: "Dentist" }).waitFor();
    // Two displays of the same size.
    await say(layer, { kind: "edges", edges: { ...edges, top: 0 } });
    await layer.locator(".point-hit").waitFor({ state: "detached" });
    // An answer about the old one comes too late.
    mac.slow = 300;
    await layer.mouse.move(1081, 231);
    await layer.waitForTimeout(60);
    await say(layer, { kind: "edges", edges });
    await layer.waitForTimeout(450);
    assert.equal(await layer.locator(".point-hit").count(), 0);
    // In the middle of taking one, nothing is added.
    await layer.mouse.click(1080, 230);
    await layer.setViewportSize({ width: 1000, height: 700 });
    await layer.getByText("The screen changed. Point again.").waitFor();
    await layer.waitForTimeout(500);
    assert.ok(mac.layer && !mac.took());
    assert.equal(await mac.main.locator(".point-chip").count(), 0);
    // Asking on a still picture starts over as well, and keeps the words.
    mac.slow = 0;
    await layer.setViewportSize({ width: 1280, height: 800 });
    await layer.getByRole("button", { name: "Ask here" }).click();
    await layer.mouse.click(400, 170);
    await ready(layer);
    await layer.keyboard.type("who was");
    await layer.setViewportSize({ width: 1000, height: 700 });
    await layer.getByText("The screen changed. Point again.").waitFor();
    assert.equal(await layer.locator(".point-stage img").count(), 0);
    assert.equal(
      await layer.getByLabel("Question for Sol").inputValue(),
      "who was",
    );
    assert.deepEqual(await mac.sent(), []);
    assert.deepEqual(layer.problems, []);
  },
  async "typed words go along with what was picked"() {
    const mac = await start();
    await mac.press();
    const layer = await mac.up();
    await layer.keyboard.type("move this");
    const add = layer.getByRole("button", { name: "Add to message" });
    await add.click();
    // Back and forth keeps them too.
    await layer.getByRole("button", { name: "Ask here" }).click();
    assert.equal(
      await layer.getByLabel("Question for Sol").inputValue(),
      "move this",
    );
    await add.click();
    await layer.mouse.click(1080, 230);
    await mac.gone();
    await mac.main.locator(".point-chip").waitFor();
    assert.equal(
      await composer(mac).inputValue(),
      "Half a thought\n\nmove this",
    );
    assert.deepEqual(await mac.sent(), []);
    // It arrives with a short move, and without one for whoever asked for that.
    const motion = () =>
      mac.main
        .locator(".point-chip")
        .evaluate((chip) => getComputedStyle(chip).animationName);
    await mac.main.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(await motion(), "land");
    await mac.main.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await motion(), "none");
    // They are in the message now, and not there a second time.
    await mac.press();
    const again = await mac.up();
    assert.equal(await again.getByLabel("Question for Sol").inputValue(), "");
  },
  async "macOS takes the permission away"() {
    const mac = await start({ ask: false });
    await mac.press();
    let layer = await mac.up();
    mac.broken = true;
    await layer.mouse.click(1080, 230);
    await layer.getByRole("button", { name: "See what to do" }).click();
    for (let i = 0; i < 60 && mac.layer; i++) await mac.main.waitForTimeout(30);
    const main = mac.main;
    await main.getByText("Your message is still here").waitFor();
    if (shots) await main.screenshot({ path: shots + "/screen-refused.png" });
    // Coming back from the settings while it is still off says so.
    mac.allowed = false;
    await main.getByRole("button", { name: "Open System Settings" }).click();
    assert.equal(mac.calls.at(-1), "point_settings");
    await main.evaluate(() => window.dispatchEvent(new Event("focus")));
    await main.getByText("macOS still says no.").waitFor();
    mac.allowed = true;
    mac.broken = false;
    await main.getByRole("button", { name: "Try again" }).click();
    layer = await mac.up();
    await layer.mouse.click(1080, 230);
    await mac.gone();
    await main.locator(".point-chip").waitFor();
    assert.equal(await composer(mac).inputValue(), "Half a thought");
    assert.deepEqual(await mac.sent(), []);
  },
  // The question comes up whole beside whatever was pressed, also at the edges.
  async "near the edges of the screen"() {
    const mac = await start();
    await mac.press();
    const layer = await mac.up();
    const edges = { top: 32, right: 0, bottom: 0, left: 80 };
    await say(layer, { kind: "edges", edges });
    for (const [x, y] of [
      [4, 4],
      [1276, 4],
      [4, 796],
      [1276, 796],
      [640, 796],
      [1276, 400],
    ]) {
      await layer.mouse.click(x, y);
      await ready(layer);
      await layer.waitForTimeout(220);
      const [ask, shut] = await layer.evaluate(() =>
        [".point-ask", ".point-shut"].map((q) =>
          document.querySelector(q).getBoundingClientRect().toJSON(),
        ),
      );
      assert.ok(ask.left >= 80 && ask.top >= 32, `${x} ${y}`);
      assert.ok(
        shut.right <= 1280 && shut.top >= 32 && ask.bottom <= 800,
        `${x} ${y}`,
      );
      assert.ok(
        x < ask.left || x > ask.right || y < ask.top || y > ask.bottom,
        `${x} ${y}`,
      );
      if (x === 1276 && y === 4) await mac.shot("screen-corner");
      await layer.keyboard.press("Escape");
      await layer.locator(".point-ring").waitFor({ state: "detached" });
      await layer.waitForTimeout(200);
    }
  },
  async "words outlive the layer"() {
    const mac = await start();
    await mac.press();
    let layer = await mac.up();
    await layer.keyboard.type("who was");
    // Posse itself ends it, so the page there has no time for anything.
    await mac.main.getByRole("button", { name: "Stop pointing" }).click();
    await mac.gone();
    await mac.press();
    layer = await mac.up();
    assert.equal(
      await layer.getByLabel("Question for Sol").inputValue(),
      "who was",
    );
    await layer.getByRole("button", { name: "Use a picture" }).click();
    await mac.main.locator(".point-sources input[type=file]").setInputFiles({
      name: "drawn.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC",
        "base64",
      ),
    });
    await mac.main.getByLabel("Question for Sol").waitFor();
    assert.equal(
      await mac.main.getByLabel("Question for Sol").inputValue(),
      "who was",
    );
  },
  async "point at the screen and ask"() {
    const mac = await start();
    await mac.press();
    const layer = await mac.up();
    assert.equal(mac.setup.bot, "a");
    // It is clear, and nothing has been looked at.
    assert.equal(await layer.locator(".point-stage img").count(), 0);
    assert.equal(mac.took(), 0);
    assert.equal(
      await layer.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      ),
      "rgba(0, 0, 0, 0)",
    );
    assert.equal(new URL(layer.url()).hash, "");
    assert.equal(
      await layer.evaluate(() => sessionStorage.workspace),
      "synthetic-key",
    );
    await mac.shot("screen-live");
    await layer.mouse.click(400, 170);
    await ready(layer);
    assert.equal(mac.took(), 1);
    assert.deepEqual(await layer.evaluate(() => window.requests), []);
    // The picture lies exactly over the screen it was taken of.
    assert.deepEqual(await layer.locator(".point-stage img").boundingBox(), {
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
    });
    await layer.keyboard.type("Research this");
    await mac.shot("screen-asking");
    await layer.keyboard.press("Enter");
    await layer.getByRole("button", { name: "Continue in chat" }).click();
    await mac.gone();
    const sent = await mac.sent();
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /^Research this\n\nThe ring/);
    assert.deepEqual(sent[0].attachments, [
      "00000000-0000-4000-8000-000000000001",
    ]);
    assert.equal(
      await mac.main.locator(".composer textarea").inputValue(),
      "Half a thought",
    );
    assert.equal(
      await mac.main.locator(".direct .chat-name b").innerText(),
      "Sol",
    );
    assert.deepEqual(mac.main.problems, []);
    assert.deepEqual(layer.problems, []);
  },
  async "drag, cancel, point again"() {
    const mac = await start({ theme: "light" });
    await mac.press();
    const layer = await mac.up();
    const drag = async () => {
      await layer.mouse.move(180, 140);
      await layer.mouse.down();
      await layer.mouse.move(700, 210, { steps: 4 });
      await layer.mouse.up();
      await ready(layer);
    };
    await drag();
    await mac.shot("screen-area");
    // Hiding is there once there is a picture to hide something in.
    await layer.getByRole("button", { name: "Hide something private" }).click();
    await drag();
    // One was drawn here. The password field is covered without asking.
    assert.equal(await layer.locator(".point-cover").count(), 2);
    await layer.keyboard.press("Escape");
    // The live screen again, without the old picture or what was drawn on it.
    await layer.locator(".point-stage img").waitFor({ state: "detached" });
    assert.equal(await layer.locator(".point-cover, .point-area").count(), 0);
    assert.equal(
      mac.calls.findLast((c) => c.startsWith("point_room")),
      "point_room:screen",
    );
    await drag();
    assert.equal(mac.took(), 2);
    await layer.keyboard.press("Escape");
    await layer.locator(".point-stage img").waitFor({ state: "detached" });
    await layer.keyboard.press("Escape");
    await mac.gone();
    assert.deepEqual(await mac.sent(), []);
    assert.deepEqual(layer.problems, []);
  },
  async "use the Mac first"() {
    const mac = await start();
    await mac.press();
    const layer = await mac.up();
    await layer.keyboard.type("what");
    await layer.getByRole("button", { name: "Use my Mac first" }).click();
    await layer.setViewportSize({ width: 340, height: 64 });
    await layer.getByRole("button", { name: "Point", exact: true }).waitFor();
    assert.equal(
      mac.calls.findLast((c) => c.startsWith("point_room")),
      "point_room:bar",
    );
    assert.equal(mac.took(), 0);
    const over = await layer.evaluate(() => {
      const bar = document.querySelector(".point-rest");
      return [
        bar.scrollWidth - bar.clientWidth,
        bar.scrollHeight - bar.clientHeight,
      ];
    });
    assert.deepEqual(over, [0, 0]);
    if (shots) await layer.screenshot({ path: shots + "/screen-bar.png" });
    await layer.getByRole("button", { name: "Point", exact: true }).click();
    await layer.setViewportSize({ width: 1280, height: 800 });
    const field = layer.getByLabel("Question for Sol");
    assert.equal(await field.inputValue(), "what");
    assert.equal(
      mac.calls.findLast((c) => c.startsWith("point_room")),
      "point_room:screen",
    );
    await layer.getByRole("button", { name: "Stop pointing" }).click();
    await mac.gone();
  },
  // The chat may still refuse, and then the words stay.
  async "answers on the screen"() {
    const mac = await start();
    await mac.press();
    let layer = await mac.up();
    await layer.locator(".point-ask[data-placed=true]").waitFor();
    await layer.mouse.click(400, 170);
    await layer.keyboard.type("Who built it?");
    await ready(layer);
    await layer.keyboard.press("Enter");
    await layer.getByText("Sol is looking…").waitFor();
    const turn = {
      id: mac.asking.id,
      detail: "",
      text: "Nobody **knows**.",
      status: "done",
    };
    await say(layer, { kind: "state", turn });
    await layer.locator(".point-answer strong").waitFor();
    await mac.shot("screen-answer");
    // The Mac is free meanwhile, and the answer is still there afterwards.
    await layer.getByRole("button", { name: "Use my Mac" }).click();
    await layer.getByText("Sol answered.").waitFor();
    await layer.getByRole("button", { name: "Go back" }).click();
    await layer
      .locator(".point-screen[data-up] .point-answer strong")
      .waitFor();
    await layer.mouse.click(400, 170);
    await ready(layer);
    await layer.keyboard.type("And here?");
    await layer.keyboard.press("Enter");
    for (let i = 0; i < 60 && mac.asking.id === turn.id; i++)
      await layer.waitForTimeout(30);
    await say(layer, {
      kind: "state",
      turn: { ...turn, id: mac.asking.id, text: "", status: "working" },
    });
    await layer.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await say(layer, {
      kind: "state",
      turn: { ...turn, id: mac.asking.id, text: "Not here either." },
    });
    await layer.getByText("Not here either.").waitFor();
    assert.equal(await layer.locator(".point-exchange").count(), 2);
    await mac.shot("screen-followup");
    await layer.keyboard.type("Look it up");
    await layer.keyboard.press("Enter");
    await layer.waitForFunction(() => window.requests.length === 2);
    for (let i = 0; i < 60 && mac.asking.text !== "Look it up"; i++)
      await layer.waitForTimeout(30);
    // About the same thing, so only the words go.
    assert.deepEqual([mac.asking.text, mac.asking.files], ["Look it up", []]);
    await layer.getByRole("button", { name: "Continue in chat" }).click();
    await mac.gone();
    assert.equal((await mac.sent()).length, 3);
  },
  async "add to the message"() {
    const mac = await start();
    await mac.press();
    const layer = await mac.up();
    await layer.mouse.click(400, 170);
    await ready(layer);
    // What the message box has room for is known here too.
    await say(layer, { kind: "state", full: true });
    await layer.getByText("There’s no room for this in your message").waitFor();
    await say(layer, { kind: "state", full: false });
    await layer.getByRole("button", { name: "Add to message" }).click();
    await mac.gone();
    const words = await mac.main.locator(".composer textarea").inputValue();
    assert.match(words, /^Half a thought\n\nWhat is this\?/);
    await mac.main.waitForFunction(() =>
      window.mock.calls.some((c) => c.path === "/upload"),
    );
    assert.deepEqual(await mac.sent(), []);
  },
  async "not allowed yet"() {
    const mac = await start({ allowed: false });
    await mac.press();
    const allow = mac.main.getByRole("button", { name: "Allow in macOS" });
    await allow.waitFor();
    // macOS only asks after a press.
    assert.ok(!mac.asked && !mac.layer);
    if (shots) await mac.main.screenshot({ path: shots + "/screen-allow.png" });
    await allow.click();
    await mac.main
      .getByRole("button", { name: "Open System Settings" })
      .click();
    assert.equal(mac.calls.at(-1), "point_settings");
    mac.allowed = true;
    await mac.main.evaluate(() => window.dispatchEvent(new Event("focus")));
    const layer = await mac.up();
    // macOS can still say no. The words and the layer stay.
    mac.broken = true;
    await layer.mouse.click(400, 170);
    await layer.getByText("macOS didn’t let Posse see the screen.").waitFor();
    assert.equal(await layer.locator(".point-ring").count(), 0);
    await layer.getByRole("button", { name: "Use a picture" }).click();
    for (let i = 0; i < 60 && mac.layer; i++) await mac.main.waitForTimeout(30);
    // Posse's own picker, without the layer.
    await mac.main.locator(".point-sources, .point-stage").first().waitFor();
    assert.deepEqual(await mac.sent(), []);
  },
  async "the layer fails or the chat goes away"() {
    const mac = await start();
    mac.failing = true;
    await mac.press();
    await mac.main.getByText("Made-up failure.").waitFor();
    mac.failing = false;
    await mac.main.getByRole("button", { name: "Try again" }).click();
    await mac.up();
    // Someone brings Posse back and stops there.
    await mac.main.getByRole("button", { name: "Stop pointing" }).click();
    await mac.gone();
    assert.deepEqual(mac.main.problems, []);
  },
};
const only = process.argv[2];
const results = await Promise.allSettled(
  Object.entries(checks)
    .filter(([name]) => !only || name.includes(only))
    .map(async ([name, check]) => {
      await check();
      console.log("ok", name);
    }),
);
await browser.close();
for (const r of results)
  if (r.status === "rejected") {
    console.error(r.reason.stack?.slice(0, 700));
    process.exitCode = 1;
  }
