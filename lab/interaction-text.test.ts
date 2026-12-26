import { test } from "node:test";
import assert from "node:assert/strict";
import { mask } from "../ui/transcript.tsx";
import { plain } from "../ui/plain.ts";
import { readPlace } from "../ui/reopen.ts";

test("the reviewed transcript masks a final quote even without a line break", () => {
  for (const end of ["", "\n", "\r\n"])
    assert.equal(
      mask("Start\n> first\r\n> last" + end),
      "Start\n[quoted text omitted]\n",
    );
  assert.equal(mask("> last"), "[quoted text omitted]\n");
});

test("plain URLs restore escaped punctuation inside protected spans", () => {
  assert.equal(plain("https://example.org/a\\_b"), "https://example.org/a_b");
  assert.equal(
    plain("See <https://example.org/\\*a\\*> and <mailto:a\\_b@example.org>"),
    "See https://example.org/*a* and a_b@example.org",
  );
});

test("saved turns must be strings even if their text would match", () => {
  for (const turn of [["turn-one"], { toString: "turn-one" }])
    assert.equal(
      readPlace(JSON.stringify({ turn, top: 0, offset: 0 })),
      undefined,
    );
});

test("denied storage access cannot interrupt reading or flushing", async () => {
  const { lastPlace, keepPlace, flushPlaces } = await import("../ui/reopen.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw Error("unavailable");
    },
  });
  try {
    assert.equal(lastPlace("sample"), undefined);
    keepPlace("sample", { turn: "turn-one", top: 0, offset: 0 });
    keepPlace("other");
    flushPlaces();
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
