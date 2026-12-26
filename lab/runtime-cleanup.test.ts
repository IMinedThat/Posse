import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isolate } from "./runtime-fixtures.ts";
import { finishRun } from "../controller/runtime-cleanup.ts";

const root = isolate();
test("failed restricted home removal releases the run and propagates the error", async () => {
  writeFileSync(root + "/file", "");
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  assert.throws(() => finishRun(root + "/file/home", release), {
    code: "ENOTDIR",
  });
  await waiting;
});

test("restricted home removal precedes release", () => {
  const home = root + "/home";
  mkdirSync(home);
  let released = false;
  finishRun(home, () => {
    assert.equal(existsSync(home), false);
    released = true;
  });
  assert.ok(released);
});
