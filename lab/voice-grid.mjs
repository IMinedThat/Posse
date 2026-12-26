// Run after integrating the speech patch and building. Silent, portless fixture.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, workspace, openPage } from "./mac-page.mjs";

function stage() {
  window.samples = [];
  window.Audio = class {
    async play() {
      window.rate = this.playbackRate;
      this.onplaying();
    }
    pause() {
      window.rate = 0;
    }
  };
  Object.defineProperty(window, "speechSynthesis", {
    value: { getVoices: () => [] },
  });
  const handle = window.fetch;
  window.fetch = async (path, options) => {
    if (path !== "/speech") return handle(path, options);
    const input = JSON.parse(options.body);
    const { op, source, language } = input;
    const services = [
      "elevenlabs",
      "google",
      "cartesia",
      "deepgram",
      "grok",
    ].map((id) => ({ id, name: id, connected: true }));
    if (op === "say") {
      samples.push(input);
      return new Response("mock");
    }
    const voices = Array.from({ length: 10 }, (_, i) => ({
      id: language + "." + i,
      name: "Voice " + i,
      note: i === 5 ? "Warm and clear" : "Conversational",
    }));
    if (op === "list") return Response.json({ services, mac: voices });
    if (source === "google" && !window.retried) {
      window.retried = true;
      return Response.json({ reason: "unavailable" }, { status: 502 });
    }
    return Response.json({ voices: source === "grok" ? [] : voices });
  };
}
const browser = await chromium.launch();
try {
  for (const dark of [true, false]) {
    const id = "00000000-0000-4000-8000-000000000001";
    const page = await openPage(browser, workspace([bot(id, "Ada")]), {
      dark,
      still: true,
      before: `(${stage})();`,
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Bot settings").click();
    const open = () => page.locator('[data-page="Speaking voice"]').click();
    await open();
    const picker = page.locator(".voice-picker");
    const radio = (name) => picker.getByRole("radio", { name });
    const selected = () =>
      page.evaluate((id) => localStorage.getItem("voice." + id), id);
    await radio(/Voice 0/).waitFor();
    assert(
      await picker
        .locator(".voices")
        .evaluate(
          (el) => el.children[0].offsetTop === el.children[1].offsetTop,
        ),
      "two voice cards fit beside each other",
    );
    await picker.getByLabel("Search voices").fill("warm");
    assert.equal(await picker.locator(".voice").count(), 1);
    await picker.getByLabel("Search voices").fill("missing");
    await picker.getByText(/No matching/).waitFor();
    await picker.getByLabel("Voice language").selectOption("fr-FR");
    await picker.getByLabel("Speed").selectOption("1.2");
    await picker.locator('[data-voice="fr-FR.0"]').waitFor();
    await button("Play a sample of Voice 2").click();
    await page.waitForFunction(() => window.rate === 1.2);
    assert.equal(await selected(), null);
    const clip = await page.evaluate(() => samples[0]);
    assert.equal(clip.voice, "fr-FR.2");
    assert.match(clip.text, /Bonjour/);
    await button("Stop").click();
    assert.equal(await page.evaluate(() => window.rate), 0);
    await radio(/Voice 0/).click();
    await page.keyboard.press("ArrowRight");
    assert.equal(await selected(), "mac:fr-FR.1");
    await button("Go back").click();
    await open();
    await picker.locator('[data-voice="fr-FR.1"][aria-checked=true]').waitFor();
    assert.equal(await picker.getByLabel("Speed").inputValue(), "1.2");
    if (process.argv.includes("--shots"))
      await picker.screenshot({ path: ".lab/grid-" + dark + ".png" });
    assert(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    for (const provider of [
      "elevenlabs",
      "google",
      "cartesia",
      "deepgram",
      "grok",
    ]) {
      await radio(provider).click();
      if (provider === "google") {
        assert.equal(await page.evaluate(() => window.rate), 0);
        await button("Retry voices").click();
      }
      if (provider === "grok")
        await picker.getByText(/No voices found/).waitFor();
      else {
        await radio(/Voice 5/).click();
        assert.equal(await selected(), provider + ":fr-FR.5");
        if (provider === "elevenlabs") {
          await button("Play a sample of Voice 1").click();
          await page.waitForFunction(() => window.rate === 1.2);
          assert.equal(
            await page.evaluate(() => samples.at(-1).source),
            provider,
          );
          assert.equal(await selected(), provider + ":fr-FR.5");
        }
      }
    }
    assert.deepEqual(page.problems, []);
    await page.close();
    console.log("Passed voice grid", dark ? "dark" : "light");
  }
} finally {
  await browser.close();
}
