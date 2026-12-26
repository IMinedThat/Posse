import { test } from "node:test";
import assert from "node:assert/strict";
import { hushes, listen, saidOver } from "../ui/voice.ts";

test("a stop after a normalized echo is still a request for silence", () => {
  for (const prefix of ["hello there ｗｏｒｌｄ", "hello there world"]) {
    const rest = saidOver(prefix + " stop", "hello there world", true);
    assert.equal(rest, "stop");
    assert.ok(hushes(rest));
  }
  assert.equal(
    saidOver("my office ﬂoor! wait", "my office floor", false),
    "wait",
  );
});

for (const failure of [
  "constructor",
  "source",
  "processor",
  "connect",
  "resume",
  "none",
])
  test(
    "microphone resources are released with failure at " + failure,
    async (t) => {
      const stop = t.mock.fn();
      const close = t.mock.fn(async () => {});
      const fail = (at: string) => {
        if (at === failure) throw Error(at);
      };
      const track = { stop };
      const stream = {
        getTracks: () => [track],
        getAudioTracks: () => [track],
      };
      class Context {
        constructor() {
          fail("constructor");
        }
        close = close;
        async resume() {
          fail("resume");
        }
        createMediaStreamSource() {
          fail("source");
          return { connect() {}, disconnect() {} };
        }
        createScriptProcessor() {
          fail("processor");
          return {
            connect() {
              fail("connect");
            },
            disconnect() {},
          };
        }
      }
      for (const [object, name, value] of [
        [globalThis, "AudioContext", Context],
        [navigator, "mediaDevices", { getUserMedia: async () => stream }],
      ] as const) {
        const was = Object.getOwnPropertyDescriptor(object, name);
        Object.defineProperty(object, name, { value, configurable: true });
        t.after(() => {
          if (was) Object.defineProperty(object, name, was);
          else Reflect.deleteProperty(object, name);
        });
      }
      const lost = t.mock.fn();
      const opened = listen("sample", {
        level() {},
        hearing() {},
        writing() {},
        text() {},
        problem() {},
        lost,
      });
      if (failure === "none") {
        const ear = await opened;
        assert.equal(stop.mock.callCount(), 0);
        ear.close();
      } else if (failure === "resume") {
        const ear = await opened;
        // The call registers the opened ear before it can handle disconnection.
        assert.equal(lost.mock.callCount(), 0);
        await Promise.resolve();
        assert.equal(lost.mock.callCount(), 1);
        ear.close();
      } else await assert.rejects(opened, new RegExp(failure));
      assert.equal(stop.mock.callCount(), 1);
      assert.equal(close.mock.callCount(), failure === "constructor" ? 0 : 1);
    },
  );
