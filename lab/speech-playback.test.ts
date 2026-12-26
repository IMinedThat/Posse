import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { getEventListeners } from "node:events";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { say } from "../ui/speech.ts";

function playback(t: TestContext) {
  const requested: string[] = [];
  const clips: WeakRef<Blob>[] = [];
  let signal: AbortSignal;
  async function fetch(url: string, init: RequestInit) {
    assert.equal(url, "/speech");
    const { op, source, text } = JSON.parse(String(init.body));
    if (op === "list")
      return Response.json({
        mac: [{ id: "local" }],
        services: [{ id: "sample", name: "Sample" }],
      });
    assert.equal(op, "say");
    signal = init.signal!;
    requested.push(source + "/" + text);
    const blob = new Blob([text]);
    clips.push(new WeakRef(blob));
    return { ok: true, blob: async () => blob };
  }
  let current: Audio;
  class Audio {
    onended!: () => void;
    onerror!: () => void;
    pause = t.mock.fn();
    url: string;
    constructor(url: string) {
      this.url = url;
    }
    async play() {
      current = this;
    }
  }
  for (const [name, value] of Object.entries({
    sessionStorage: { getItem: () => null },
    fetch,
    Audio,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }

  return { requested, clips, signal: () => signal, current: () => current };
}

// Include the Blob lifetime checks with
// node --expose-gc --import tsx --test lab/speech-playback.test.ts
test("finished clips are released while the caller keeps the stop callback", async (t) => {
  const { requested, clips, signal, current } = playback(t);
  const parts = Array.from({ length: 12 }, (_, i) => "Sentence " + i);
  const expected = parts.map((text) => "mac/" + text);
  const end = t.mock.fn();
  const stop = say(parts, "", 1, { end });
  await setImmediate();
  for (const [i, text] of parts.entries()) {
    assert.deepEqual(requested, expected.slice(0, i + 2));
    const { url } = current();
    assert.equal(await resolveObjectURL(url)?.text(), text);
    if (i === parts.length - 1 && global.gc) {
      global.gc();
      assert.ok(clips.slice(0, -1).every((clip) => !clip.deref()));
    }
    current().onended();
    await setImmediate();
    assert.equal(resolveObjectURL(url), undefined);
  }
  assert.equal(end.mock.callCount(), 1);
  assert.equal(getEventListeners(signal(), "abort").length, 0);
  if (global.gc) {
    global.gc();
    assert.ok(clips.every((clip) => !clip.deref()));
  }
  stop();
  assert.ok(signal().aborted);
});

test("fallback drops the previous voice's prefetch and stop cancels playback", async (t) => {
  const { requested, clips, signal, current } = playback(t);
  const end = t.mock.fn();
  const stop = say(["one", "two", "three"], "sample:reader", 1, { end });
  await setImmediate();
  const first = current();
  first.onerror();
  await setImmediate();
  assert.equal(resolveObjectURL(first.url), undefined);
  assert.deepEqual(requested, [
    "sample/one",
    "sample/two",
    "mac/one",
    "mac/two",
  ]);
  const retry = current();
  assert.equal(await resolveObjectURL(retry.url)?.text(), "one");
  stop();
  stop();
  await setImmediate();
  assert.equal(retry.pause.mock.callCount(), 1);
  assert.equal(resolveObjectURL(retry.url), undefined);
  assert.ok(signal().aborted);
  assert.equal(end.mock.callCount(), 0);
  assert.equal(requested.length, 4);
  if (global.gc) {
    global.gc();
    assert.ok(clips.every((clip) => !clip.deref()));
  }
});
