import { test } from "node:test";
import assert from "node:assert/strict";
process.env.TEST_WORKSPACE = "1";
const { speech } = await import("../controller/speech.ts");

test("voice services get the words and nothing else", async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const calls: { url: string; headers: any; body: any }[] = [];
  let answer: (url: string) => Response = () => new Response("{}");
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({
      url,
      headers: init.headers,
      body: init.body && JSON.parse(init.body),
    });
    assert.equal(init.redirect, "error");
    return answer(url);
  }) as typeof fetch;
  const key = "test-key-test-key-test";
  const cases = {
    elevenlabs: {
      list: { voices: [{ voice_id: "a1", name: "Sarah - Warm, Calm" }] },
      voice: { id: "a1", name: "Sarah", note: "Warm, Calm" },
      host: "api.elevenlabs.io",
      text: (b: any) => b.text,
    },
    google: {
      list: {
        voices: [{ id: "Kore", display_name: "Kore", accent: "American" }],
      },
      voice: { id: "Kore", name: "Kore", note: "American" },
      host: "generativelanguage.googleapis.com",
      text: (b: any) => b.input[0].content[0].text,
    },
    cartesia: {
      list: { data: [{ id: "c-1", name: "Skylar", tagline: "Friendly" }] },
      voice: { id: "c-1", name: "Skylar", note: "Friendly" },
      host: "api.cartesia.ai",
      text: (b: any) => b.transcript,
    },
    deepgram: {
      list: {
        tts: [
          { name: "zeus", canonical_name: "aura-2-zeus-en" },
          { name: "celeste", canonical_name: "aura-2-celeste-es" },
          { name: "asteria", canonical_name: "aura-asteria-en" },
        ],
      },
      voice: { id: "aura-2-zeus-en", name: "Zeus" },
      host: "api.deepgram.com",
      text: (b: any) => b.text,
    },
    grok: {
      list: { voices: [{ voice_id: "eve", name: "Eve" }] },
      voice: { id: "eve", name: "Eve" },
      host: "api.grok.com",
      text: (b: any) => b.text,
    },
  };
  for (const [source, x] of Object.entries(cases)) {
    // Nothing leaves before there is a key.
    calls.length = 0;
    const say = { op: "say", source, voice: x.voice.id, text: "Hello there." };
    assert.deepEqual((await speech(say)).body, { reason: "access" });
    assert.equal(calls.length, 0);
    // A key that doesn't work isn't kept.
    answer = () => new Response("no", { status: 401 });
    assert.deepEqual((await speech({ op: "connect", source, key })).body, {
      reason: "access",
    });
    assert.deepEqual((await speech(say)).body, { reason: "access" });
    answer = () => Response.json(x.list);
    const found = await speech({ op: "connect", source, key });
    assert.deepEqual(JSON.parse(JSON.stringify(found.body)), {
      voices: [x.voice],
    });
    calls.length = 0;
    answer = () =>
      source === "google"
        ? Response.json({
            steps: [
              { type: "thought" },
              {
                type: "model_output",
                content: [{ type: "audio", data: btoa("sound") }],
              },
            ],
          })
        : new Response("sound");
    assert.equal(String((await speech(say)).audio), "sound");
    assert.equal(calls.length, 1);
    const [sent] = calls;
    assert.equal(new URL(sent.url).host, x.host);
    assert.equal(x.text(sent.body), "Hello there.");
    assert.ok(!sent.url.includes(key), "keys stay out of addresses");
    assert.ok(JSON.stringify(sent.headers).includes(key));
    answer = () => new Response("", { status: 429 });
    assert.deepEqual((await speech(say)).body, { reason: "limited" });
    assert.equal((await speech({ op: "disconnect", source })).status, 200);
    assert.deepEqual((await speech(say)).body, { reason: "access" });
  }
  for (const bad of [
    { op: "say", source: "grok", voice: "../x", text: "Hi" },
    { op: "say", source: "grok", voice: "eve", text: "x".repeat(1001) },
    { op: "say", source: "constructor", voice: "eve", text: "Hi" },
    { op: "connect", source: "grok", key: 'x" -a "other-account' },
    { op: "voices", source: "mac" },
    {},
  ])
    assert.equal((await speech(bad)).status, 400);
});
