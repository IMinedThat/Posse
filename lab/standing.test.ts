import { test } from "node:test";
import assert from "node:assert/strict";
import { unconfirmed } from "../ui/thread.ts";

const turn = (status: string, more = {}) => ({
  id: "r1",
  prompt: "",
  text: "",
  detail: "",
  from: 1,
  status,
  ...more,
});
test("a remembered reply counts as work only once something says so", () => {
  // Not caught up, and nobody else knows of it.
  assert(unconfirmed(turn("working"), false));
  assert(unconfirmed(turn("tool"), false, "another"));
  // The list of running replies names it.
  assert(!unconfirmed(turn("working"), false, "r1"));
  // Caught up: what the chat says stands, also through a lost connection.
  assert(!unconfirmed(turn("working"), true));
  // Finished ones never were in doubt.
  for (const status of ["done", "cancelled", "error", "interrupted"])
    assert(!unconfirmed(turn(status), false), status);
  assert(!unconfirmed(undefined, false));
});
