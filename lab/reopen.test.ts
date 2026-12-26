import { test } from "node:test";
import assert from "node:assert/strict";
import {
  flushPlaces,
  keepPlace,
  lastPlace,
  readOpen,
  readPlace,
} from "../ui/reopen.ts";

const disk = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
};
test("anything but an id opens nothing", () => {
  assert.deepEqual(readOpen('{"bot":"scout"}'), { bot: "scout" });
  assert.deepEqual(readOpen('{"room":"r-1","bot":"scout"}'), { room: "r-1" });
  for (const value of [
    null,
    undefined,
    "",
    "{",
    "null",
    "[]",
    '"main"',
    '{"bot":7}',
    '{"bot":""}',
    '{"bot":"a b"}',
    '{"bot":"<b>"}',
    JSON.stringify({ bot: "x".repeat(65) }),
  ])
    assert.equal(readOpen(value), undefined, String(value));
});
test("only a whole line is returned to", () => {
  const place = { turn: "turn-a-1", offset: 12, top: 60.5 };
  assert.deepEqual(
    readPlace(JSON.stringify({ ...place, text: "secret" })),
    place,
  );
  for (const wrong of [
    { ...place, turn: "a" },
    { ...place, turn: undefined },
    { ...place, offset: 1.5 },
    { ...place, offset: "1" },
    { ...place, top: null },
  ])
    assert.equal(readPlace(JSON.stringify(wrong)), undefined);
});
test("the last line is written, and an ended one is removed", (t) => {
  const store = disk();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: store,
  });
  t.after(() => {
    flushPlaces(store);
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const at = (top: number) => ({ turn: "turn-a", offset: -1, top });
  keepPlace("w.scout", at(1));
  keepPlace("w.scout", at(2));
  keepPlace("w.main", at(3));
  assert.equal(store.kept.size, 0);
  flushPlaces();
  assert.deepEqual(lastPlace("w.scout", store), at(2));
  assert.deepEqual(lastPlace("w.main", store), at(3));
  assert.equal(lastPlace("other.main", store), undefined);
  keepPlace("w.scout");
  flushPlaces(store);
  assert.equal(lastPlace("w.scout", store), undefined);
  assert.equal(store.kept.size, 1);
});
test("storage that refuses is the same as none", () => {
  const no = () => {
    throw Error("off");
  };
  const store = { getItem: no, setItem: no, removeItem: no };
  keepPlace("w.a", { turn: "turn-a", offset: 0, top: 0 });
  assert.doesNotThrow(() => flushPlaces(store));
  assert.equal(lastPlace("w.a", store), undefined);
});
