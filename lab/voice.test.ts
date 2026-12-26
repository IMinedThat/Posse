import assert from "node:assert/strict";
import test from "node:test";
import { hushes, pcm16, saidOver, Sentences, speakable } from "../ui/voice.ts";

const rate = 16000;
const sound = (seconds: number, level: number) =>
  Array.from({ length: Math.round((seconds * rate) / 1024) }, () =>
    Float32Array.from({ length: 1024 }, (_, i) => level * Math.sin(i / 3)),
  );
function hear(...parts: Float32Array[][]) {
  const ear = new Sentences(rate);
  return parts
    .flat()
    .map((part) => ear.push(part))
    .filter((x) => x !== undefined);
}

test("voice PCM clips symmetrically and rounds half samples toward positive infinity", () => {
  const audio = new Float32Array([
    -Infinity, -2, -1, -0.5, -0, 0, 0.5, 1, 2, Infinity, NaN,
  ]);
  assert.deepEqual(
    pcm16(audio),
    new Int16Array([
      -32767, -32767, -32767, -16383, 0, 0, 16384, 32767, 32767, 32767, 0,
    ]),
  );
});

test("a sentence ends after a pause and keeps its first word", () => {
  const [heard, ...more] = hear(
    sound(2, 0.001),
    sound(1.5, 0.2),
    sound(1, 0.001),
  );
  assert.equal(more.length, 0);
  assert(heard.length > rate * 1.7 && heard.length < rate * 3);
});
test("a short breath doesn't split a sentence, and two pauses make two", () => {
  const talk = sound(0.8, 0.2);
  assert.equal(hear(talk, sound(0.4, 0.001), talk, sound(1, 0.001)).length, 1);
  assert.equal(hear(talk, sound(1, 0.001), talk, sound(1, 0.001)).length, 2);
});
test("clicks and steady room noise aren't speech", () => {
  assert.equal(
    hear(sound(1, 0.001), sound(0.07, 0.4), sound(2, 0.001)).length,
    0,
  );
  assert.equal(hear(sound(6, 0.009)).length, 0);
});
test("a long monologue is still sent", () => {
  assert.equal(hear(sound(30, 0.2)).length, 1);
});
test("replies are read one finished sentence at a time", () => {
  assert.deepEqual(speakable("Rice works. It costs 3.", false), [
    "Rice works.",
  ]);
  assert.deepEqual(speakable("Rice works. It costs 3.5 dollars. Then", false), [
    "Rice works.",
    "It costs 3.5 dollars.",
  ]);
  assert.deepEqual(speakable("Rice works. It costs 3.5 dollars", true), [
    "Rice works.",
    "It costs 3.5 dollars",
  ]);
});
test("formatting, links and code aren't read out", () => {
  assert.deepEqual(
    speakable(
      "## Plan\n- **Boil** the [rice](https://a.example/x.y)\n- See https://b.example/z\n```js\nlet a = 1.2;\n```\n",
      true,
    ),
    ["Plan", "Boil the rice", "See a link", "The code is in the chat."],
  );
});

const reply =
  "The capital of France is Paris. It sits on the Seine, and about two million people live there.";
test("a bot's own voice never interrupts it", () => {
  for (const heard of [
    "",
    "The capital of France is Paris.",
    "capital of France is Parris it sits on the sane",
    "about two million people live their",
    "it's on the Seine and about",
    "it sits on the sane",
  ])
    for (const finished of [false, true])
      assert.equal(saidOver(heard, reply, finished), "", heard);
});
test("someone talking over a bot is heard", () => {
  assert.equal(
    saidOver("What about Germany?", reply, false),
    "What about Germany?",
  );
  assert.equal(
    saidOver("of France is Paris. What about Germany?", reply, true),
    "What about Germany?",
  );
  assert.equal(saidOver("sits on the wait", reply, false), "wait");
  // What the recognizer really wrote when two voices were mixed.
  const short = "The capital of France is Paris.";
  for (const heard of [
    "capital of Francis, Paris. What is the capital?",
    "The capital of France. What is the capital?",
    "What is the capital?",
  ])
    assert.equal(saidOver(heard, short, false), "What is the capital?");
  for (const spoken of [short, reply])
    assert.equal(
      saidOver("What is the capital of Germany?", spoken, true),
      "What is the capital of Germany?",
    );
  assert.equal(saidOver("capital of Francis, Paris.", short, true), "");
  // One other word isn't enough until the sentence is over.
  assert.equal(saidOver("Why?", reply, false), "");
  assert.equal(saidOver("Why?", reply, true), "Why?");
  assert.equal(saidOver("Is it big?", "", true), "Is it big?");
});
test("asking for silence isn't sent as a message", () => {
  for (const text of [
    "Stop.",
    "Okay, stop!",
    "Wait, wait.",
    "Hold on a second",
  ])
    assert(hushes(text), text);
  for (const text of ["Stop the timer", "Wait, what about Germany?", "Why?"])
    assert(!hushes(text), text);
});
test("an unfinished sentence can drop its start", () => {
  const ear = new Sentences(rate);
  for (const part of sound(3, 0.2)) ear.push(part);
  ear.keep(1.5);
  assert(ear.hearing);
  assert(Math.abs(ear.heard().length - rate * 1.5) <= 1024);
});
