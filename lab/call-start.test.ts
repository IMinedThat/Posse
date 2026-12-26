import assert from "node:assert/strict";
import test from "node:test";
import { type Phase, callState } from "../ui/call-state.ts";
import {
  type CallRoute,
  knows,
  learn,
  parts,
  readerOf,
  routeKey,
} from "../ui/call-route.ts";

const route: CallRoute = {
  ready: true,
  talk: "chatgpt",
  model: "GPT-6.2 Sol",
  backup: false,
  work: "chatgpt",
  billed: false,
};
const mine = { ...route, talk: "none", work: "none", model: "" } as const;
const key = { ...mine, work: "anthropic", billed: true } as const;
const reader = { id: "elevenlabs", name: "ElevenLabs" };
const who = (rows: { who: string }[]) => rows.map((x) => x.who);

test("before a call, everyone who gets something is named once", () => {
  assert.deepEqual(who(parts(mine, "Ada")), ["mac"]);
  assert.deepEqual(who(parts(route, "Ada")), ["mac", "chatgpt"]);
  assert.deepEqual(who(parts(key, "Ada", reader)), [
    "mac",
    "anthropic",
    "elevenlabs",
  ]);
  for (const row of parts(key, "Ada", reader)) assert.ok(row.cost, row.who);
});
test("plan use, extra cost and unknown cost are told apart", () => {
  const cost = (rows: ReturnType<typeof parts>, of: string) =>
    rows.find((x) => x.who === of)!.cost!;
  assert.match(cost(parts(route, "Ada"), "chatgpt"), /your ChatGPT plan/);
  assert.match(cost(parts(route, "Ada"), "chatgpt"), /can’t see/);
  assert.match(cost(parts(key, "Ada"), "anthropic"), /Billed to your API key/);
  assert.match(cost(parts(route, "Ada", reader), reader.id), /doesn’t know/);
});
test("the fallback is only promised when there is one", () => {
  const plan = (r: CallRoute) => parts(r, "Ada")[1].gets;
  assert.doesNotMatch(plan(route), /this Mac answers/);
  assert.match(plan({ ...route, backup: true }), /this Mac answers/);
  assert.match(plan(route), /after you hang up/);
});
test("a voice service counts only when it gets the words", () => {
  const services = [
    { ...reader, connected: true },
    { id: "grok", name: "Grok", connected: false },
  ];
  const found = { mac: [{ id: "sam", name: "Sam" }], services };
  assert.equal(readerOf("", found), undefined);
  assert.equal(readerOf("mac:sam", found), undefined);
  assert.equal(readerOf("grok:a", found), undefined);
  assert.equal(readerOf("gone:a", found), undefined);
  assert.equal(readerOf("elevenlabs:a", found)?.name, "ElevenLabs");
  // The list didn't load, so the choice may still be used.
  assert.ok(readerOf("elevenlabs:a", { mac: [], services: [] }));
});
test("it explains again only when someone else gets something", () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
  const first = routeKey(route);
  assert.equal(knows(first), false);
  learn(first);
  assert.equal(knows(first), true);
  assert.equal(knows(routeKey({ ...route, model: "GPT-7" })), true);
  for (const other of [
    routeKey(route, reader),
    routeKey({ ...route, backup: true }),
    routeKey({ ...route, talk: "claude" }),
    routeKey(key),
  ])
    assert.equal(knows(other), false, other);
  store.set("posse.call-routes", "{broken");
  assert.equal(knows(first), false);
});
test("the controller describes the route that the call takes", async () => {
  process.env.TEST_WORKSPACE = "1";
  const { callRoute } = await import("../controller/call-route.ts");
  const { talkModel } = await import("../controller/talk.ts");
  const local = !!talkModel();
  const of = (auth: string, remote_model = "") =>
    callRoute({ auth, remote_model } as Parameters<typeof callRoute>[0]);
  const plan = of("claude", "claude-opus-5-6");
  assert.deepEqual(plan, {
    ready: true,
    talk: "claude",
    model: "Claude Opus 5.6",
    backup: local,
    work: "claude",
    billed: false,
  });
  // A key never pays for the talk, only for the work.
  const billed = of("api-key", "gpt-test");
  assert.equal(billed.talk, "none");
  assert.equal(billed.billed, true);
  assert.equal(billed.backup, false);
  assert.equal(billed.ready, local);
  assert.equal(of("none").billed, false);
});

test("a failure, an interruption and a stop on a call are three things", () => {
  const failed = callState({ phase: "failed" }),
    lost = callState({ phase: "listening", lost: true }),
    stopped = callState({ phase: "listening", stopped: true });
  assert.equal(failed.face.feeling, "stuck");
  assert.equal(lost.face.feeling, "interrupted");
  assert.equal(stopped.face.feeling, "listening");
  assert.equal(new Set([failed, lost, stopped].map((x) => x.status)).size, 3);
});
test("every moment of a call has words, and only work wears the mark", () => {
  const phases: Phase[] = [
    "asking",
    "connecting",
    "listening",
    "hearing",
    "thinking",
    "speaking",
    "failed",
  ];
  const flags = [
    "muted",
    "review",
    "away",
    "form",
    "deaf",
    "lost",
    "stopped",
  ] as const;
  for (const phase of phases)
    for (let bits = 0; bits < 1 << flags.length; bits++) {
      const now = Object.fromEntries(
        flags.map((flag, i) => [flag, !!(bits & (1 << i))]),
      );
      const { status, face } = callState({ phase, ...now });
      assert.ok(status);
      assert.ok(!("succeeded" in face), "nothing here is a success");
      if (face.signal) assert.equal(status, "Thinking");
      if (status === "Listening")
        assert.ok(!now.muted && !now.deaf && !now.lost && !now.review);
      if (phase === "asking" || phase === "failed")
        assert.notEqual(face.feeling, "listening");
    }
});
