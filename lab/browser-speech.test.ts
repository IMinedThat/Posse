import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { say } from "../ui/speech.ts";

const missing = "No voice is installed, so replies are text only.";

function browser(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const clear = t.mock.method(globalThis, "clearTimeout");
  const events: string[] = [];
  const voice = { localService: true, lang: navigator.language };
  const synth = Object.assign(new EventTarget(), {
    voices: [] as (typeof voice)[],
    getVoices: () => synth.voices,
    speak(words: SpeechSynthesisUtterance) {
      events.push(`speak ${words.text} at ${words.rate}`);
      words.onstart?.({} as SpeechSynthesisEvent);
      words.onend?.({} as SpeechSynthesisEvent);
    },
  });
  const globals = {
    window: globalThis,
    speechSynthesis: synth,
    SpeechSynthesisUtterance: class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
    sessionStorage: { getItem: () => null },
    fetch: async () => Response.json({ mac: [], services: [] }),
  };
  for (const [name, value] of Object.entries(globals)) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (was) Object.defineProperty(globalThis, name, was);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  return {
    events,
    clear,
    waiting: () => getEventListeners(synth, "voiceschanged").length,
    change(localService = true) {
      synth.voices = [{ ...voice, localService }];
      synth.dispatchEvent(new Event("voiceschanged"));
    },
    async read(parts: string[]) {
      const stop = say(parts, "", 1.25, {
        start: (at) => events.push(`start ${at}`),
        heard: (letters) => events.push(`heard ${letters}`),
        problem: (message) => events.push(message),
        end: () => events.push("end"),
      });
      await setImmediate();
      return stop;
    },
  };
}

test("a missing voice costs one wait and one notice per reply", async (t) => {
  const { events, waiting, change, read } = browser(t);
  for (const count of [1, 4, 12]) {
    events.length = 0;
    await read(Array(count).fill("Hello."));
    assert.equal(waiting(), 1);
    t.mock.timers.tick(999);
    await setImmediate();
    assert.deepEqual(events, []);
    t.mock.timers.tick(1);
    await setImmediate();
    assert.deepEqual(events, [missing, "end"]);
    assert.equal(waiting(), 0);
  }
  change();
  await setImmediate();
  assert.deepEqual(events, [missing, "end"]);
  events.length = 0;
  await read(["Hi."]);
  assert.deepEqual(events, ["speak Hi. at 1.25", "start 0", "heard 3", "end"]);
});

test("a usable voice arriving during the wait reads from the start", async (t) => {
  const { events, waiting, clear, change, read } = browser(t);
  await read(["One.", "Next."]);
  change(false);
  await setImmediate();
  assert.deepEqual(events, []);
  t.mock.timers.tick(900);
  change();
  await setImmediate();
  assert.equal(waiting(), 0);
  assert.equal(clear.mock.callCount(), 1);
  assert.deepEqual(events, [
    "speak One. at 1.25",
    "start 0",
    "heard 4",
    "speak Next. at 1.25",
    "start 1",
    "heard 5",
    "end",
  ]);
});

test("stopping during voice discovery releases the wait without callbacks", async (t) => {
  const { events, waiting, clear, change, read } = browser(t);
  const stop = await read(["Hello."]);
  assert.equal(waiting(), 1);
  stop();
  assert.equal(waiting(), 0);
  assert.equal(clear.mock.callCount(), 1);
  change();
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.deepEqual(events, []);
});

test("without browser speech support the reply finishes immediately", async (t) => {
  const { events, read } = browser(t);
  Reflect.deleteProperty(globalThis, "speechSynthesis");
  await read(["One.", "Two."]);
  assert.deepEqual(events, [missing, "end"]);
});
