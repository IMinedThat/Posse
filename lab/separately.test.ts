import assert from "node:assert/strict";
import test from "node:test";
import { separately } from "../controller/separately.ts";

test("one failing item doesn't stop the ones after it", async () => {
  const done: number[] = [],
    said: string[] = [];
  const failed = await separately(
    [1, 2, 3, 4],
    async (n) => {
      if (n % 2 === 0) throw Error("private detail");
      done.push(n);
    },
    "Routines",
    (line) => said.push(line),
  );
  assert.deepEqual(done, [1, 3]);
  assert.equal(failed, 2);
  assert.deepEqual(said, ["Routines: 2 failed. Will retry."]);
});
