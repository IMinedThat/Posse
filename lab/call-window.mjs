// A voice call in the built window, with everything around it made up.
//   npm run build && node --import tsx lab/call-window.mjs [--shots]
// The microphone, the recognizer, the bot and the voice are objects in the page.
// Nothing is recorded, nothing is played and no request leaves the process.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const shots = process.argv.includes("--shots") && ".lab/call-window/";
if (shots) mkdirSync(shots, { recursive: true });
const plan = {
  ready: true,
  talk: "chatgpt",
  model: "GPT-Test",
  backup: false,
  work: "chatgpt",
  billed: false,
};
const Ada = "00000000-0000-4000-8000-000000000001";
const state = () =>
  workspace([
    bot(Ada, "Ada", { preview: "" }),
    bot("00000000-0000-4000-8000-000000000002", "Bo", { avatar: 14 }),
  ]);

// Runs in the page after the mock controller.
function stage() {
  const line = (window.line = {
    // What the controller says about the route, and who can read aloud.
    route: undefined,
    services: [],
    refuse: "",
    opened: 0,
    closed: 0,
    posts: [],
    sent: [],
    lines: [],
    jobs: [],
    // Set to hold back an answer until it is released.
    hold: false,
    release: undefined,
    down: false,
    answer: { text: "Sure. Here is the second part of it." },
    playing: undefined,
    played: 0,
  });
  const json = (value, status = 200) =>
    new Response(JSON.stringify(value), { status });
  const plain = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), location.href);
    if (url.pathname === "/voice")
      return init.method === "POST"
        ? json({ text: line.words })
        : json({ ready: true });
    if (!["/calls", "/speech"].includes(url.pathname))
      return plain(input, init);
    const body = JSON.parse(init.body);
    if (url.pathname === "/speech") {
      if (body.op === "list")
        return json({
          mac: [{ id: "sam", name: "Sam" }],
          services: line.services,
        });
      line.sent.push(body);
      return new Response(new Blob(["sound"]));
    }
    line.posts.push(body);
    if (line.down) throw new TypeError("Load failed");
    if (body.op === "route")
      return line.route ? json(line.route) : json({}, 500);
    if (body.op === "start") return json({}, 201);
    if (body.op === "state")
      return json({ lines: line.lines, jobs: line.jobs });
    if (body.op === "say") {
      line.lines.push({
        seq: line.lines.length + 1,
        speaker: "person",
        value: body.text,
      });
      if (line.hold) await new Promise((ok) => (line.release = ok));
      const seq = line.lines.length + 1;
      line.lines.push({ seq, speaker: "bot", value: line.answer.text });
      return json({ ...line.answer, line: seq });
    }
    return json({});
  };
  // The made-up address isn't a secure one, so the page lacks both of these.
  let calls = 0;
  crypto.randomUUID = () =>
    "00000000-0000-4000-9000-" + String(++calls).padStart(12, "0");
  const getUserMedia = async () => {
    line.opened++;
    if (line.refuse) throw new DOMException("", line.refuse);
    const track = { stop: () => line.closed++ };
    line.track = track;
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia } });
  window.AudioContext = class {
    sampleRate = 16000;
    resume = async () => {};
    close = async () => {};
    createMediaStreamSource = () => ({ connect() {}, disconnect() {} });
    createScriptProcessor = () =>
      (line.tap = { connect() {}, disconnect() {}, onaudioprocess: null });
  };
  // Someone says something: a second of sound, then a pause.
  const frames = (level, count) => {
    const samples = new Float32Array(1024).fill(level);
    for (let i = 0; i < count; i++)
      line.tap.onaudioprocess?.({
        inputBuffer: { getChannelData: () => samples },
      });
  };
  line.talk = (words) => {
    line.words = words;
    frames(0.2, 12);
  };
  line.pause = () => frames(0, 16);
  line.hear = (words) => {
    line.talk(words);
    line.pause();
  };
  // A clip that plays until it is told to finish.
  window.Audio = class {
    duration = 2;
    currentTime = 0;
    async play() {
      line.playing = this;
      line.played++;
      this.onplaying();
      this.currentTime = 1;
      this.ontimeupdate();
    }
    pause() {
      if (line.playing === this) line.playing = undefined;
    }
  };
  line.finish = () => {
    const clip = line.playing;
    line.playing = undefined;
    clip?.onended();
  };
}

const browser = await chromium.launch();
async function open(options = {}) {
  const {
    route = plan,
    services = [],
    known = false,
    voice,
    ...rest
  } = options;
  const page = await openPage(browser, state(), {
    ...rest,
    before: `(${stage})();
      line.route = ${JSON.stringify(route)};
      line.services = ${JSON.stringify(services)};
      ${known ? `localStorage.setItem("posse.call-routes", ${JSON.stringify(JSON.stringify(["chatgpt|||"]))});` : ""}
      ${voice ? `localStorage["voice.${Ada}"] = ${JSON.stringify(voice)};` : ""}`,
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const call = page.getByRole("group", { name: "Voice call with Ada" });
  const line = (work, ...rest) => page.evaluate(work, ...rest);
  const status = async (text) => {
    await call
      .locator('[role="status"]')
      .filter({ hasText: new RegExp("^" + text + "$") })
      .waitFor();
  };
  const face = () =>
    call.locator(".caller .face").evaluate((node) => ({
      mood: node.dataset.mood ?? "",
      gesture: node.dataset.gesture ?? "",
    }));
  await button("Start voice call").click();
  return { page, button, call, line, status, face };
}
const opened = () => window.line.opened;
const shot = async (page, name) => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: shots + name + ".png" });
};

const checks = {
  async "the microphone waits for Start call"() {
    const { page, button, call, line, status } = await open();
    await status("Before you talk");
    const text = await call.innerText();
    for (const part of [
      "This Mac",
      "No recording is saved or sent",
      "ChatGPT · GPT-Test",
      "Counts toward your ChatGPT plan",
    ])
      assert(text.includes(part), part);
    assert(await call.evaluate((node) => node === document.activeElement));
    await shot(page, "notice");
    assert.equal(await line(opened), 0);
    await button("Not now").click();
    await call.waitFor({ state: "detached" });
    await button("Start voice call").click();
    await status("Before you talk");
    await page.keyboard.press("Escape");
    await call.waitFor({ state: "detached" });
    assert.equal(await line(opened), 0);
    assert.deepEqual(
      [...new Set(await line(() => window.line.posts.map((p) => p.op)))],
      ["route"],
      "backing out must not start or end a call",
    );
    // Agreeing once is enough, also after the window was closed.
    await button("Start voice call").click();
    await button("Start call").click();
    await status("Listening");
    await button("Hang up").click();
    await button("Start voice call").click();
    await status("Listening");
    assert.equal(await line(opened), 2);
    assert.equal(await line(() => window.line.closed), 1);
    await button("Hang up").click();
    // Someone else now gets the work, so it asks again.
    await line(() => {
      window.line.route = { ...window.line.route, talk: "claude" };
    });
    await button("Start voice call").click();
    await status("Before you talk");
    assert.match(await call.innerText(), /Claude plan/);
    assert.equal(await line(opened), 2);
    return page;
  },
  async "the list says On a call only after Start call"() {
    const { page, button, line } = await open();
    const rows = page.locator(".sidebar, aside").first();
    const named = () => rows.getByText("On a call").count();
    const other = page.getByRole("button", { name: /^Bo\b/ }).first();
    // Ada is the main bot, and Bo is an ordinary row.
    for (const [name, start] of [
      ["Ada", undefined],
      ["Bo", other],
    ]) {
      const card = page.getByRole("group", { name: "Voice call with " + name });
      const says = card.locator('[role="status"]');
      if (start) {
        await line(() => localStorage.removeItem("posse.call-routes"));
        await start.click();
        await button("Start voice call").click();
      }
      await says.getByText("Before you talk").waitFor();
      assert.equal(await named(), 0, name + " before Start call");
      await button("Not now").click();
      await card.waitFor({ state: "detached" });
      assert.equal(await named(), 0, name + " after Not now");
      // Agreed, but the microphone is refused.
      await line(() => (window.line.refuse = "NotAllowedError"));
      await button("Start voice call").click();
      await button("Start call").click();
      await says.getByText("Couldn’t start").waitFor();
      assert.equal(await named(), 0, name + " after it failed to start");
      await line(() => (window.line.refuse = ""));
      await button("Try again").click();
      await says.getByText("Listening").waitFor();
      assert.equal(await named(), 1, name + " on the call");
      await button("Hang up").click();
      await card.waitFor({ state: "detached" });
      assert.equal(await named(), 0, name + " after hanging up");
    }
    return page;
  },
  async "a paid voice and an API key are named"() {
    const { page, call, status } = await open({
      dark: false,
      width: 480,
      route: {
        ready: true,
        talk: "none",
        model: "",
        backup: false,
        work: "api-key",
        billed: true,
      },
      services: [{ id: "elevenlabs", name: "ElevenLabs", connected: true }],
      voice: "elevenlabs:x",
    });
    await status("Before you talk");
    const text = await call.innerText();
    assert.match(text, /OpenAI[\s\S]*Billed to your API key/);
    assert.match(text, /ElevenLabs[\s\S]*may charge/);
    await shot(page, "notice-light-narrow");
    const wide = await call.evaluate((n) => n.scrollWidth - n.clientWidth);
    assert(wide <= 0, "the notice is wider than its card");
    return page;
  },
  async "nobody to talk to never opens the microphone"() {
    const { page, button, call, line, status, face } = await open({
      route: { ...plan, ready: false },
    });
    await status("Couldn’t start");
    assert.match(await call.innerText(), /Calls need ChatGPT or Claude/);
    assert.equal(await line(opened), 0);
    assert.equal((await face()).mood, "stuck");
    assert.equal(await button("Hang up").count(), 0);
    await shot(page, "failed");
    await line((route) => (window.line.route = route), plan);
    await button("Try again").click();
    await status("Before you talk");
    assert.equal(await call.getByRole("alert").count(), 0);
    await line(() => (window.line.down = true));
    await button("Not now").click();
    await button("Start voice call").click();
    await status("Couldn’t start");
    assert.match(await call.innerText(), /Couldn’t reach Posse/);
    await button("Close").click();
    await call.waitFor({ state: "detached" });
    return page;
  },
  async "a refused microphone can be tried again"() {
    const { page, button, call, line, status } = await open({ known: true });
    await status("Listening");
    await button("Hang up").click();
    await line(() => (window.line.refuse = "NotAllowedError"));
    await button("Start voice call").click();
    await status("Couldn’t start");
    assert.match(await call.innerText(), /Allow it in System Settings/);
    await line(() => (window.line.refuse = ""));
    await button("Try again").click();
    await status("Listening");
    return page;
  },
  async "talking, transcript and stopping"() {
    const { page, button, call, line, status, face } = await open({
      known: true,
    });
    await status("Listening");
    await line(() => {
      window.line.hold = true;
      window.line.hear("What is next?");
    });
    await status("Thinking");
    await line(() => {
      window.line.hold = false;
      window.line.release();
    });
    await status("Speaking");
    assert.equal((await face()).mood, "talking");
    await button("Transcript").click();
    const words = page.getByRole("region", { name: "Call transcript" });
    await words.getByText("What is next?").waitFor();
    await words.locator("[data-now]").getByText("Sure.").waitFor();
    await shot(page, "transcript");
    await button("Interrupt").click();
    await status("Stopped");
    const looks = [];
    for (let i = 0; i < 8; i++) {
      looks.push(await face());
      await page.waitForTimeout(60);
    }
    for (const { mood, gesture } of looks) {
      assert.notEqual(mood, "stuck", "stopping isn't a failure");
      assert(!["cheer", "wink"].includes(gesture), "stopping isn't a success");
    }
    await status("Listening");
    assert.equal(await line(() => window.line.playing), undefined);
    const cut = await line(() => window.line.posts.find((p) => p.op === "cut"));
    assert(cut && cut.heard.length < "Sure. Here".length, "what was heard");
    assert.equal(await words.locator("[data-now]").count(), 0);
    // Talking over the answer does the same.
    await line(() => window.line.hear("Tell me more."));
    await status("Speaking");
    await line(() => window.line.hear("Hold on, something else entirely."));
    await page.waitForFunction(
      () => window.line.posts.filter((p) => p.op === "cut").length === 2,
    );
    // An answer read to its end goes back to listening.
    await status("Speaking");
    await line(() => window.line.finish());
    await page.waitForFunction(() => window.line.playing);
    await line(() => window.line.finish());
    await status("Listening");
    await button("Call settings").click();
    const more = call.getByText("Where your words go");
    await more.click();
    await call.getByText("Counts toward your ChatGPT plan").waitFor();
    await shot(page, "settings");
    return page;
  },
  async "hanging up while it thinks"() {
    const { page, button, call, line, status } = await open({ known: true });
    await status("Listening");
    await line(() => {
      window.line.hold = true;
      window.line.hear("Look something up.");
    });
    await status("Thinking");
    await button("Hang up").click();
    await call.waitFor({ state: "detached" });
    await line(() => window.line.release());
    await page.waitForFunction(() =>
      window.line.posts.some((p) => p.op === "end"),
    );
    await page.waitForTimeout(200);
    assert.equal(await line(() => window.line.played), 0, "it kept talking");
    assert.equal(await line(() => window.line.closed), 1);
    return page;
  },
  async "a lost microphone comes back in the same call"() {
    const { page, button, call, line, status, face } = await open({
      known: true,
    });
    await status("Listening");
    await line(() => window.line.track.onended());
    await status("Can’t hear you");
    assert.equal((await face()).mood, "stuck");
    assert.match(await call.innerText(), /microphone was disconnected/);
    assert.equal(await button("Mute").count(), 0);
    await shot(page, "deaf");
    await line(() => (window.line.refuse = "NotFoundError"));
    await button("Reconnect microphone").click();
    await call.getByText("No microphone found.").waitFor();
    await line(() => (window.line.refuse = ""));
    await button("Reconnect microphone").click();
    await status("Listening");
    await line(() => window.line.hear("Are you there?"));
    await status("Speaking");
    const ops = await line(() => window.line.posts.map((p) => p.op));
    assert.equal(ops.filter((x) => x === "start").length, 1);
    assert(!ops.includes("end"));
    return page;
  },
  async "a lost connection looks like waiting"() {
    const { page, line, status, face } = await open({ known: true });
    await status("Listening");
    await line(() => (window.line.down = true));
    await status("Reconnecting…");
    assert.equal((await face()).mood, "interrupted");
    await line(() => (window.line.down = false));
    await status("Listening");
    return page;
  },
  async "an email from the call says where it waits"() {
    const { page, line, status, call } = await open({ known: true });
    await status("Listening");
    const job = { id: "1", prompt: "", label: "email to Sarah", told: true };
    await line(
      (job) => (window.line.jobs = [{ ...job, state: "working" }]),
      job,
    );
    const item = call.getByRole("list", { name: "Working on" }).locator("li");
    await item.getByText("email to Sarah").waitFor();
    assert.equal(await item.locator("small").count(), 0);
    await line(
      (job) => (window.line.jobs = [{ ...job, state: "done", waits: true }]),
      job,
    );
    await item.getByText("not sent yet, check it in the chat").waitFor();
    await shot(page, "email");
    // They sent or discarded it on its card.
    await line(
      (job) => (window.line.jobs = [{ ...job, state: "done", waits: false }]),
      job,
    );
    await item.waitFor({ state: "detached" });
    return page;
  },
  async "reduced motion keeps every state readable"() {
    const { page, button, call, line, status, face } = await open({
      still: true,
      known: true,
    });
    await status("Listening");
    await line(() => window.line.hear("Go on."));
    await status("Speaking");
    await button("Interrupt").click();
    await status("Stopped");
    const moving = await call.evaluate((node) =>
      node
        .getAnimations({ subtree: true })
        .filter((a) => a.effect.getTiming().iterations === Infinity)
        .map((a) => a.animationName),
    );
    assert.deepEqual(moving, []);
    await line(() => window.line.track.onended());
    await status("Can’t hear you");
    assert.equal((await face()).mood, "stuck");
    return page;
  },
  async "another chat keeps the call in reach"() {
    const { page, button, call, status, line } = await open();
    await status("Before you talk");
    await page.getByRole("button", { name: /^Bo\b/ }).first().click();
    await status("Open the chat to start");
    assert.equal(await line(opened), 0);
    assert.equal(
      await button("Start voice call").getAttribute("title"),
      "Close the other call first",
    );
    await button("Return to your call with Ada").click();
    await button("Start call").click();
    await status("Listening");
    await button("Hang up").click();
    await call.waitFor({ state: "detached" });
    return page;
  },
};
let failed = 0;
try {
  // Each has its own page, so a few can go at once.
  const queue = Object.entries(checks);
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let next; (next = queue.shift());) {
        const [name, check] = next;
        try {
          const page = await check();
          assert.deepEqual(page.problems, [], "errors in the page");
          await page.context().close();
          console.log("ok   " + name);
        } catch (error) {
          failed++;
          console.log("FAIL " + name + "\n     " + error.stack.slice(0, 900));
        }
      }
    }),
  );
} finally {
  await browser.close();
}
if (failed) process.exitCode = 1;
else console.log("Passed: simulated voice calls");
