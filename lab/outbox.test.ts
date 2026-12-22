import test from "node:test";
import assert from "node:assert/strict";
import { delivery } from "../mobile/expo/outbox.ts";
test("paired message retry preserves the exact request and checks owner changes, expiry and lost acknowledgments", () => {
  const message = {
    text: "Hello",
    id: "1",
    generation: 5,
    identityRevision: 6,
    created: 100,
  };
  const feed = { ...message, turns: [] };
  assert.equal(delivery(message, feed, 200), "retry");
  assert.equal(delivery(message, { ...feed, generation: 7 }, 200), "conflict");
  assert.equal(
    delivery(message, { ...feed, identityRevision: 7 }, 200),
    "conflict",
  );
  assert.equal(delivery(message, feed, 90000000), "conflict");
  assert.equal(
    delivery(message, { ...feed, turns: [{ id: "1", prompt: "Hello" }] }, 200),
    "sent",
  );
  assert.equal(
    delivery(message, { ...feed, turns: [{ id: "1", prompt: "Other" }] }, 200),
    "conflict",
  );
});
