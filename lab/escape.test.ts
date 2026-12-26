import { test } from "node:test";
import assert from "node:assert/strict";
import { dismiss } from "../ui/escape.ts";

test("one press closes only what opened last", () => {
  const closed: string[] = [];
  const layer = (name: string, open = true) => ({
    close: () => (open ? void closed.push(name) : false),
  });
  const page = layer("page"),
    question = layer("question");
  assert.equal(dismiss([page, question]), question);
  assert.deepEqual(closed, ["question"]);
  // One with nothing to close passes it on.
  assert.equal(dismiss([page, layer("empty", false)]), page);
  assert.deepEqual(closed, ["question", "page"]);
  assert.equal(dismiss([layer("empty", false)]), undefined);
  assert.equal(dismiss([]), undefined);
});
