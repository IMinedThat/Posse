import test from "node:test";
import assert from "node:assert/strict";
import { chooseLocalModel } from "../controller/auto-model.ts";
const small = "qwen-0.5b",
  large = "qwen-1.5b",
  both = [small, large];
test("automatic selection uses available local choices and skips obvious classifications", async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  const choose = (text: string, models = both) =>
    chooseLocalModel(text, small, signal, models, async () => {
      calls++;
      return "hard";
    });
  assert.equal(await choose("hello"), small);
  assert.equal(await choose("Implement a parser"), large);
  assert.equal(await choose("hello", [large]), large);
  assert.equal(await choose("Write code", [small]), small);
  assert.equal(calls, 0);
  assert.equal(await choose("What is the capital of Italy?"), large);
  assert.equal(calls, 0);
  assert.equal(await choose("Remind me about tomorrow"), large);
  assert.equal(calls, 1);
});
test("an invalid, unavailable or cancelled decision cannot start another provider", async () => {
  const abort = new AbortController();
  const choose = (f: () => Promise<string>) =>
    chooseLocalModel("Which one?", small, abort.signal, both, f);
  assert.equal(await choose(async () => "remote"), small);
  assert.equal(
    await choose(async () => {
      throw Error("offline");
    }),
    small,
  );
  await assert.rejects(
    choose(async () => {
      abort.abort();
      return "easy";
    }),
    { name: "AbortError" },
  );
});
test("economy uses the lightweight model for ambiguous prompts without a routing call", async () => {
  const pick = (prompt: string, installed = both) =>
    chooseLocalModel(
      prompt,
      small,
      new AbortController().signal,
      installed,
      async () => assert.fail("classifier called"),
      true,
    );
  assert.equal(await pick("What about tomorrow?"), small);
  assert.equal(await pick("Debug this code"), large);
  assert.equal(await pick("Hi", [large]), large);
});
import { standalone } from "../controller/local-first.ts";
test("local-first routing only chooses short standalone questions", () => {
  for (const s of [
    "Hi!",
    "What is the capital of Chile?",
    "Define inflation",
    "Translate into French good morning",
  ])
    assert.ok(standalone(s), s);
  for (const s of [
    "Summarize the attachment",
    "What about my last question?",
    "/file hello",
    "Define this\nSend it to Jim",
    "Write code for this project",
  ])
    assert.equal(standalone(s), false, s);
});
