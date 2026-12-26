import { test } from "node:test";
import assert from "node:assert/strict";
import {
  exchanged,
  going,
  listed,
  standing,
  type Handoff,
} from "../ui/handoffs.ts";

const handoff = (more: Partial<Handoff> = {}): Handoff => ({
  id: "h1",
  run: "r1",
  source: "main",
  target: "scout",
  name: "Scout",
  avatar: 25,
  color: null,
  status: "working",
  created: "2026-12-25T09:00:00Z",
  ...more,
});
const message = (id: string, from: string, created: string, text = id) => ({
  id,
  from,
  text,
  created,
});

test("only this chat’s own records for the messages asked about are shown", () => {
  const items = [
    handoff({ id: "late", created: "2026-12-25T10:00:00Z" }),
    handoff({ id: "early", created: "2026-12-25T10:30:00+02:00" }),
    handoff({ id: "other chat", source: "aria" }),
    handoff({ id: "other message", run: "r9" }),
    handoff({ id: "to itself", target: "main" }),
    handoff({ id: "unknown", status: "thinking" as Handoff["status"] }),
    handoff({ id: "nameless", name: "" }),
    null,
  ];
  assert.deepEqual(
    listed({ handoffs: items }, "main", ["r1"]).map((h) => h.id),
    ["early", "late"],
  );
  assert.deepEqual(listed({ handoffs: [] }, "main", ["r1"]), []);
  for (const bad of [null, {}, { handoffs: "no" }])
    assert.throws(() => listed(bad, "main", ["r1"]));
});
test("an exchange is in order, once, and only between its two bots", () => {
  const { messages } = exchanged(
    {
      handoff: handoff({ status: "replied" }),
      messages: [
        message("b", "scout", "2026-12-25T09:02:00Z"),
        message("a", "main", "2026-12-25T09:01:00Z"),
        message("b", "scout", "2026-12-25T09:02:00Z"),
        message("stranger", "aria", "2026-12-25T09:01:30Z"),
        message("empty", "scout", "2026-12-25T09:03:00Z", "  "),
        message("same time", "main", "2026-12-25T09:02:00Z"),
      ],
    },
    handoff(),
  );
  assert.deepEqual(
    messages.map((m) => m.id),
    ["a", "b", "same time"],
  );
});
test("an answer about another handoff is refused", () => {
  for (const other of [
    { id: "h2" },
    { source: "aria" },
    { target: "aria" },
    { run: "r2" },
  ])
    assert.throws(() =>
      exchanged({ handoff: handoff(other), messages: [] }, handoff()),
    );
  assert.throws(() => exchanged({ handoff: handoff() }, handoff()));
  assert.throws(() => exchanged(null, handoff()));
});
test("only a handoff that waits for a bot is still going", () => {
  const all = Object.keys(standing) as Handoff["status"][];
  assert.deepEqual(
    all.filter((status) => going(handoff({ status }))),
    ["queued", "working"],
  );
});
