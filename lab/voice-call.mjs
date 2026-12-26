import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { query } from "./engine.mjs";
import { mkdirSync, readFileSync, unlinkSync } from "node:fs";

const out = ".lab/voice/";

// A recording stands in for the microphone, and nothing is played aloud. The
// hidden browser has no audio devices of its own.
const recordings = new Map();
function recording(text, voice) {
  const key = text + (voice ?? "");
  if (!recordings.has(key)) {
    mkdirSync(out, { recursive: true });
    const file = out + `spoken-${process.pid}.wav`;
    execFileSync("/usr/bin/say", [
      ...(voice ? ["-v", voice] : []),
      "-o",
      file,
      "--data-format=LEI16@48000",
      text,
    ]);
    recordings.set(key, readFileSync(file).toString("base64"));
    unlinkSync(file);
  }
  return recordings.get(key);
}
// The two halves don't depend on each other, so they can run side by side.
export async function voiceCall({ page, path, request, leaving }) {
  await page.addInitScript(() => {
    let line;
    navigator.mediaDevices.getUserMedia = async () => {
      if (window.refuse) throw new DOMException("", "NotAllowedError");
      const context = new AudioContext();
      line = context.createMediaStreamDestination();
      return line.stream;
    };
    // Plays recordings into the microphone, on top of each other.
    window.hear = async (...sounds) => {
      for (const [sound, volume, delay] of sounds) {
        const bytes = Uint8Array.from(atob(sound), (c) => c.charCodeAt(0));
        const source = line.context.createBufferSource();
        source.buffer = await line.context.decodeAudioData(bytes.buffer);
        const gain = line.context.createGain();
        gain.gain.value = volume;
        source.connect(gain).connect(line);
        source.start(line.context.currentTime + delay);
      }
    };
    const said = (window.said = []);
    let queue = [];
    class Line {
      constructor(text) {
        this.text = text;
      }
    }
    const next = () => {
      const line = queue[0];
      if (!line) return;
      said.push(line.text);
      window.rate = line.rate;
      line.onstart?.();
      setTimeout(() => {
        if (queue[0] !== line) return;
        queue.shift();
        line.onend?.();
        next();
      }, window.slow ?? 700);
    };
    const synth = Object.assign(new EventTarget(), {
      getVoices: () =>
        ["Ava", "Tom"].map((name) => ({
          name,
          voiceURI: name,
          lang: "en-US",
          localService: true,
        })),
      speak: (line) => queue.push(line) === 1 && next(),
      cancel() {
        const old = queue;
        queue = [];
        for (const line of old) line.onerror?.();
      },
    });
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    window.SpeechSynthesisUtterance = Line;
  });
  // These checks use the browser's own voice, which only writes words down.
  await page.route("**/speech", (route) =>
    route.fulfill({ json: { mac: [], services: [] } }),
  );
  await page.reload();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const call = page.locator(".call");
  const status = (name) =>
    call.getByRole("status").getByText(name, { exact: true }).waitFor();

  // Audio is only accepted from the owner, and only as audio.
  assert.equal(
    (await request("/voice?conversation=main&rate=5", {})).status,
    400,
  );
  assert.equal(
    (await fetch(new URL("/voice?conversation=main", page.url()))).status,
    401,
  );

  // Each sound is [words, volume, delay in seconds, voice].
  const hear = (...sounds) =>
    page.evaluate(
      (x) => window.hear(...x),
      sounds.map(([text, volume = 1, delay = 0, voice]) => [
        recording(text, voice),
        volume,
        delay,
      ]),
    );
  const turns = page.locator(".turn");
  const words = page.getByRole("region", { name: "Call transcript" });
  // Everything said so far on the call, whichever chat is open.
  const said = (pattern, timeout = 25000) =>
    page.waitForFunction(
      ([source]) => window.said.some((x) => new RegExp(source, "i").test(x)),
      [pattern.source],
      { timeout },
    );
  const quiet = () => page.evaluate(() => (window.said.length = 0));
  const written = (pattern) =>
    words.getByText(pattern).first().waitFor({ timeout: 25000 });

  // The first call says where the words go before the microphone opens.
  const agree = async () => {
    await status("Before you talk");
    await button("Start call").click();
  };
  async function leave() {
    await button("Start voice call").click();
    await agree();
    // The call goes on in another chat, and the words reach the right bot.
    await status("Listening");
    const scout = page.locator('.row[title="AI Scout"]');
    await scout.click();
    await page.locator(".call.away").waitFor();
    assert(await button("Start voice call").isDisabled());
    const other = await turns.count();
    await quiet();
    await hear(["What is the capital of Italy?"]);
    await said(/Rome/);
    await page.setViewportSize({ width: 390, height: 780 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: out + "away-phone.png" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await status("Listening");
    await page.screenshot({ path: out + "away.png" });
    // Work can be asked for and heard about without opening that chat.
    await quiet();
    await hear(["Please write a short packing list for a weekend trip."]);
    await said(/on it|starting now/);
    await said(/packing list.* is ready/);
    assert.equal(await turns.count(), other, "the open chat is left alone");
    await status("Listening");
    // Something that needs a form waits for its own chat.
    await hear(["Show me what you remember."]);
    await status("Open the chat to continue");
    await page.waitForTimeout(400);
    await page.screenshot({ path: out + "away-review.png" });
    await page.getByRole("button", { name: /^Return to your call/ }).click();
    await page.locator(".action-card").first().waitFor();
    assert.equal(
      await turns.getByText("capital of Italy").count(),
      0,
      "talk stays out of the chat",
    );
    await page.waitForTimeout(400);
    await page.screenshot({ path: out + "returned.png" });
    await scout.click();
    await button("Hang up").click();
    await call.waitFor({ state: "detached" });
    await page.getByText(/^Call ended · \d+:\d\d$/).waitFor();
    await page.locator('.chief[title="Chief of Staff"]').click();
    await page
      .locator(".call-card")
      .getByText(/packing list/i)
      .waitFor();
    await scout.click();

    // A bot made here works the same way, and its call ends if it's put away.
    const made = await request("/bots", {
      op: "create",
      name: "Writer",
      category: "Writing",
      engine: "codex",
      avatar: 1,
    });
    assert.equal(made.status, 201);
    const writer = (await made.json()).id;
    const row = page.locator('.row[title="Writer"]');
    await row.click();
    await button("Start voice call").click();
    await status("Listening");
    await quiet();
    await hear(["What is the capital of Spain?"]);
    await said(/Madrid/);
    await scout.click();
    await page.locator(".call.away").waitFor();
    await row.getByText("On a call").waitFor();
    await status("Listening");
    await quiet();
    await hear(["What is the capital of Italy?"]);
    await said(/Rome/);
    await page.getByRole("button", { name: /^Return to your call/ }).click();
    await button("Transcript").click();
    await written(/Italy/);
    await status("Listening");
    // A connected provider is never a reason to stop and ask.
    await query(
      path,
      "UPDATE bots SET auth='chatgpt',remote_model='gpt-test' WHERE name='Writer'",
    );
    await button("Transcript").click();
    await hear(["Write a short poem about the sea."]);
    await status("Listening");
    assert.equal(
      await call.getByRole("button", { name: "Send", exact: true }).count(),
      0,
    );
    await scout.click();
    const { bots, revision } = await (
      await request("/bots", { op: "list" })
    ).json();
    const bot = bots.find((b) => b.id === writer);
    const away = await request("/bots?conversation=" + writer, {
      op: "archive",
      layout: revision,
      generation: bot.generation,
      revision: bot.identity_revision,
    });
    assert.equal(away.status, 200);
    await call.waitFor({ state: "detached" });
  }
  if (leaving) {
    await leave();
    console.log("Passed a call that goes on outside its chat");
    return;
  }
  const before = await turns.count();
  await button("Start voice call").click();
  await agree();
  await status("Listening");
  await page.screenshot({ path: out + "listening.png" });
  // The voice takes its time, which leaves room to talk over it.
  await page.evaluate(() => (window.slow = 60000));
  await hear(["Hello there. What is the capital of France?"]);
  await said(/Paris|France/);
  await status("Speaking");
  await page.screenshot({ path: out + "speaking.png" });
  const first = await page.evaluate(() => window.said[0]);
  assert.equal(await button("Start voice call").count(), 0);
  await button("Transcript").click();
  await written(/capital of France/i);
  await words.getByText(first.slice(0, 12)).first().waitFor();
  const lines = () => words.locator("> div").count();

  // Hearing itself through the speakers changes nothing, however loud.
  let count = await lines();
  await hear([first, 0.8], [first, 0.15, 5]);
  await page.waitForTimeout(11000);
  await status("Speaking");
  assert.equal(await lines(), count, "a bot doesn't answer itself");
  // A person is heard over that voice, which stops at once.
  await hear(
    [first, 0.15],
    ["What is the capital of Germany?", 1, 1, "Daniel"],
  );
  await written(/Germany/i);
  await status("Speaking");
  assert.equal(
    await words.getByText(/^You The capital/i).count(),
    0,
    "its own words aren't taken for someone else's",
  );
  // Asking for silence stops the voice and needs no answer.
  await page.waitForTimeout(1200);
  count = await lines();
  await hear(["Stop."]);
  await status("Listening");
  await page.waitForTimeout(2500);
  assert.equal(await lines(), count);
  await page.screenshot({ path: out + "transcript.png" });
  assert.equal(await turns.count(), before, "talk stays out of the chat");

  await button("Call settings").click();
  await button("Retry voices").waitFor();
  // A voice of this Mac is turned into sound here and played by the page.
  const asked = [];
  await page.unroute("**/speech");
  await page.route("**/speech", async (route) => {
    asked.push(route.request().postDataJSON());
    await route.continue();
  });
  await button("Retry voices").click();
  await page.getByLabel("Speed", { exact: true }).selectOption("1.2");
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + "settings.png" });
  const picker = page.getByLabel("Voice for this bot");
  await picker.getByRole("radio", { name: /^Daniel/ }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + "settings.png" });
  await picker.getByRole("button", { name: "Play a sample of Daniel" }).click();
  await picker.getByRole("button", { name: "Stop" }).waitFor();
  await picker
    .getByRole("button", { name: "Play a sample of Daniel" })
    .waitFor();
  await quiet();
  count = asked.length;
  await hear(["What is the capital of France?"]);
  await status("Speaking");
  await status("Listening");
  const played = asked.slice(count).filter((x) => x.op === "say");
  assert.ok(played.length && played.every((x) => /Daniel/.test(x.voice)));
  assert.equal(await page.evaluate(() => window.said.length), 0);
  await page.unroute("**/speech");
  await page.route("**/speech", (route) =>
    route.fulfill({ json: { mac: [], services: [] } }),
  );
  await button("Call settings").click();
  await button("Call settings").click();
  // Talking over can be turned off.
  await page.getByLabel(/Interrupt by talking/).uncheck();
  await quiet();
  await hear(["What is the capital of Portugal?"]);
  await said(/Lisbon|Portugal/);
  assert.equal(await page.evaluate(() => window.rate), 1.2);
  await quiet();
  await hear(["What is the capital of Spain?"]);
  await page.waitForTimeout(5000);
  await status("Speaking");
  assert.equal(await page.evaluate(() => window.said.length), 0);
  await button("Interrupt").click();
  await page.getByLabel(/Interrupt by talking/).check();
  await button("Transcript").click();
  await page.evaluate(() => (window.slow = 500));

  // Work runs on its own while the talk goes on, then it's announced.
  await quiet();
  await hear(["Can you write a packing list for a weekend trip?"]);
  await said(/on it|starting now/);
  await page
    .getByRole("list", { name: "Working on" })
    .getByText(/packing list/i)
    .waitFor();
  await page.screenshot({ path: out + "working.png" });
  await hear(["What is the capital of Japan?"]);
  await said(/Tokyo/);
  await said(/packing list for a weekend trip is ready/);
  await turns.last().locator(".reply").getByText(/\w{3}/).first().waitFor();
  assert.equal(await turns.count(), before + 1, "only the work is posted");
  await status("Listening");
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + "posted.png" });

  // A reminder is read back, and only a yes sets it.
  const routines = async () =>
    (
      await (
        await request("/routines?conversation=main", { op: "list" })
      ).json()
    ).routines;
  const planned = (await routines()).length;
  await quiet();
  await hear(["Remind me to drink water every day at nine P.M."]);
  await said(/Every day at 9:00 PM, drink water/);
  await said(/Should I set that up/);
  await status("Listening");
  assert.equal((await routines()).length, planned);
  await hear(["Yes, please."]);
  await said(/^Done/);
  assert.equal((await routines()).length, planned + 1);
  await status("Listening");

  await button("Mute").click();
  await status("Muted");
  count = await lines();
  await hear(["What is the capital of Spain?"]);
  await page.waitForTimeout(5000);
  assert.equal(await lines(), count, "nothing is heard while muted");
  // Typing stays an ordinary chat and isn't read out.
  await quiet();
  await page.locator(".composer textarea").fill("Hello");
  await page.keyboard.press("Enter");
  await turns
    .last()
    .locator(".mine")
    .getByText(/^Hello$/)
    .waitFor();
  await turns.last().locator(".reply").first().waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => window.said.length), 0);
  await button("Unmute").click();

  // What can't be done now is kept for the review after the call.
  await hear(["What's the weather like today?"]);
  await said(/can’t see the weather/);
  await status("Listening");
  await hear([
    "After this call, write a short email to my landlord about the heating.",
  ]);
  await said(/after we hang up/);
  await status("Listening");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + "phone.png" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await hear(["Okay, thanks. Bye."]);
  await said(/^Bye/);
  await call.waitFor({ state: "detached" });

  // The call leaves one card, with the words inside and what is still owed.
  const card = page.locator(".call-card");
  await card.getByText(/packing list for a weekend trip/i).waitFor();
  assert.equal(await card.count(), 1);
  await page
    .getByText(/Still in progress when the call ended: email to your landlord/)
    .waitFor();
  await card.getByRole("button").click();
  await card
    .getByText(/capital of France/i)
    .first()
    .waitFor();
  await card
    .getByText(/capital of Japan/i)
    .first()
    .waitFor();
  await page.screenshot({ path: out + "card.png" });
  await turns
    .nth(before + 4)
    .locator(".reply")
    .getByText(/landlord|heating/i)
    .first()
    .waitFor({ timeout: 40000 });
  await turns.last().locator(".reply").first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + "after.png" });
  assert.equal(await turns.count(), before + 5);
  await page.reload();
  await card.waitFor();

  // The bot looks a call over, and says nothing when nothing is owed.
  await button("Start voice call").click();
  await status("Listening");
  await page.waitForTimeout(500);
  await hear(["What is the capital of Spain?"]);
  await said(/Madrid/);
  await button("Hang up").click();
  const review = turns.last().locator(".call-review");
  await turns.last().locator(".call-card").waitFor();
  assert.equal(await review.count(), 0);
  await turns
    .last()
    .getByRole("button", { name: /^Voice call, .*capital/i })
    .waitFor();
  assert.equal(await turns.last().locator(".reply, .mine").count(), 0);
  const activeBot = page.locator(".roster [data-bot-name].active");
  assert.equal(await activeBot.getAttribute("data-status"), null);
  assert.equal(await activeBot.locator('[data-gesture="cheer"]').count(), 0);
  await page.screenshot({ path: out + "reviewed.png" });

  // Asked to write something, it does.
  await button("Start voice call").click();
  await status("Listening");
  await page.waitForTimeout(500);
  await hear(["When you review this call, say something in the chat."]);
  await said(/once we hang up/);
  await button("Hang up").click();
  await turns.last().locator(".call-card[data-follow-up]").waitFor();
  await turns.last().locator(".reply").waitFor();
  assert.equal(await review.count(), 0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + "answered.png" });

  // Typing by voice fills the draft and sends nothing.
  const typed = await turns.count();
  await button("Voice typing").click();
  await page.waitForTimeout(500);
  await hear(["What is the capital of France?"]);
  await page.waitForFunction(
    () =>
      /capital of France/i.test(
        document.querySelector(".composer textarea").value,
      ),
    undefined,
    { timeout: 25000 },
  );
  await page.screenshot({ path: out + "typing.png" });
  await button("Stop voice typing").click();
  await button("Send").waitFor();
  assert.equal(await turns.count(), typed);
  await page.locator(".composer textarea").fill("");

  // A refused microphone says how to fix it.
  await page.evaluate(() => (window.refuse = true));
  await button("Start voice call").click();
  await status("Couldn’t start");
  await call.getByText(/Allow it in System Settings/).waitFor();
  await page.screenshot({ path: out + "refused.png" });
  await button("Close").click();
  await page.evaluate(() => (window.refuse = false));

  // Any bot can be called, even after the first one was put away.
  const main = (state) =>
    query(path, "UPDATE conversations SET lifecycle=$1 WHERE id='main'", [
      state,
    ]);
  await main("archived");
  await page.reload();
  await button("Start voice call").waitFor({ timeout: 15000 });
  await main("active");

  console.log("Passed a spoken call, talking over it and voice typing");
}
