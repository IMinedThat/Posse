import assert from "node:assert/strict";
import test from "node:test";
import {
  absorb,
  blank,
  firstShown,
  keep,
  recall,
  type Row,
  unless,
} from "../ui/thread.ts";
import { called, invitation } from "../controller/hello.ts";

let seq = 0;
const row = (run: string, kind: string, value = ""): Row => ({
  seq: ++seq,
  run,
  kind,
  value,
});

test("only the message something happened to becomes a new object", () => {
  const chat = absorb(blank, [
    row("a", "user", "One"),
    row("a", "text", "First"),
    row("a", "done"),
    row("b", "user", "Two"),
  ]);
  const next = absorb(chat, [row("b", "text", "Sec"), row("b", "text", "ond")]);
  assert.equal(next.messages[0], chat.messages[0]);
  assert.notEqual(next.messages[1], chat.messages[1]);
  assert.equal(next.messages[1].text, "Second");
  assert.equal(chat.messages[1].text, "", "the earlier state is untouched");
  assert.equal(next.settled, chat.messages[0].ended);
  assert.equal(next.cursor, seq);
});

test("reading a chat in one go or in parts gives the same result", () => {
  const rows = [
    row("a", "user", "One"),
    row("a", "tool", "Looking"),
    row("a", "text", "First"),
    row("", "identity", JSON.stringify({ name: "Ada", avatar: 1 })),
    row("a", "done"),
    row("b", "user", "/file x"),
    row("b", "fileReview", "x"),
  ];
  let parts = blank;
  for (const r of rows) parts = absorb(parts, [r]);
  assert.deepEqual(parts, absorb(blank, rows));
  assert.equal(parts.messages[1].status, "review");
  assert.equal(parts.messages[1].ticket, rows[6].seq);
  assert.equal(parts.identity?.revision, rows[3].seq);
});

test("mixed batches match full replay at every pair of boundaries", () => {
  const rows = [
    row("a", "user", "First"),
    row("a", "done"),
    row("b", "user", "Second"),
    row("b", "text", "One"),
    row("", "permission", "true"),
    row("b", "text", " two"),
    row("a", "noted", "Late note"),
    row("b", "done"),
    row("c", "user", "Third"),
    row("c", "text", "Discard me"),
    row("", "reset"),
    row("c", "text", "Stale"),
    row("b", "user", "New"),
    row("b", "text", "Fresh"),
    row("b", "done"),
  ];
  const replay = rows.map((_, i) => absorb(blank, rows.slice(0, i + 1)));
  for (let i = 0; i < rows.length; i++) {
    const before = absorb(blank, rows.slice(0, i + 1));
    for (let j = i + 1; j < rows.length; j++) {
      const batch = rows.slice(i + 1, j + 1);
      const after = absorb(before, batch);
      assert.deepEqual(after, replay[j]);
      assert.deepEqual(before, replay[i]);
      for (const message of before.messages) {
        const current = after.messages.find((m) => m.id === message.id);
        if (current && !batch.some((r) => r.run === message.id))
          assert.equal(current, message);
      }
    }
  }
});

test("a cleared chat keeps who the bot is but none of its messages", () => {
  const chat = absorb(blank, [
    row("", "identity", JSON.stringify({ name: "Ada", avatar: 1 })),
    row("a", "user", "One"),
    row("a", "done"),
    row("", "reset"),
    row("b", "user", "Two"),
  ]);
  assert.deepEqual(
    chat.messages.map((m) => m.id),
    ["b"],
  );
  assert.equal(chat.settled, 0);
  assert.equal(chat.identity?.name, "Ada");
});

test("a chat with nothing new keeps its list of messages", () => {
  const chat = absorb(blank, [row("a", "user", "One")]);
  const next = absorb(chat, [row("", "effort", '{"effort":"high"}')]);
  assert.equal(next.messages, chat.messages);
  assert.equal(next.thinking.effort, "high");
});

test("recent chats come back as they were, and old ones make room", () => {
  const chat = absorb(blank, [row("a", "user", "One")]);
  keep("first", chat);
  assert.equal(recall("first"), chat);
  for (let i = 0; i < 8; i++) keep("other " + i, chat);
  assert.equal(recall("first"), blank);
  // Nothing has arrived yet, so there is nothing worth keeping.
  keep("empty", blank);
  assert.equal(recall("other 0"), chat);
  assert.equal(recall("empty").cursor, -1);
});

test("a long chat shows its newest part and reaches back for a link", () => {
  const messages = Array.from({ length: 300 }, (_, i) => ({ id: "m" + i }));
  assert.equal(firstShown(messages), 240);
  assert.equal(firstShown(messages.slice(0, 12)), 0);
  assert.equal(firstShown(messages, "m200"), 200, "stays put once chosen");
  assert.equal(firstShown(messages, "m200", "m10"), 0);
  assert.equal(firstShown(messages, "m200", "m150"), 130);
  assert.equal(firstShown(messages, "m200", "m280"), 200);
  assert.equal(firstShown(messages, "gone"), 240);
});

test("an answer that says the same keeps the earlier one", () => {
  const old = { bots: [{ id: "a" }] };
  assert.equal(unless({ bots: [{ id: "a" }] })(old), old);
  assert.notEqual(unless({ bots: [{ id: "b" }] })(old), old);
});

test("a hello is the bot's own message, and only a real name is passed on", () => {
  const [m] = absorb(blank, [
    row("h", "user"),
    row("h", "spoken", "hello"),
    row("h", "text", "Hey Alex!"),
    row("h", "done", "completed"),
  ]).messages;
  assert.deepEqual(
    [m.hello, m.spoken, m.prompt, m.status, m.text],
    [true, true, "", "done", "Hey Alex!"],
  );
  assert.match(invitation(called(" Alex ")), /Say hello to Alex\./);
  assert.match(invitation(called("")), /Say hello\./);
  for (const odd of [undefined, 4, "a\nb", "x".repeat(41)])
    assert.equal(called(odd), "");
});

test("steps stay with their message and never change how it ended", () => {
  const chat = absorb(blank, [
    row("a", "user", "Send it"),
    row("a", "tool", "Using Gmail…"),
    row(
      "a",
      "step",
      JSON.stringify({ n: 1, title: "Send email", write: true, state: "going" }),
    ),
    row("a", "step", JSON.stringify({ n: 1, state: "sent" })),
  ]);
  assert.equal(chat.messages[0].status, "tool", "the line above it stays");
  assert.equal(chat.settled, 0);
  const stopped = absorb(chat, [row("a", "cancelled", "Cancelled")]);
  const end = seq;
  assert.equal(stopped.settled, end);

  // The answer to a change that was on its way arrives after the stop. The
  // chat can still be marked as read, which takes its newest event.
  const late = absorb(stopped, [
    row("a", "step", JSON.stringify({ n: 1, state: "done" })),
  ]);
  const [m] = late.messages;
  assert.deepEqual(
    [m.status, m.detail, m.ended, m.steps?.[0].state],
    ["cancelled", "Cancelled", end, "done"],
  );
  assert.equal(late.settled, seq);
  const noted = absorb(late, [row("a", "noted", "Remembered: tea")]);
  assert.equal(noted.settled, seq);
  assert.deepEqual(noted.messages[0].noted, ["Remembered: tea"]);
  assert.equal(noted.messages[0].status, "cancelled");
});

test("a step remembers how much had been said when it began", () => {
  const [m] = absorb(blank, [
    row("a", "user", "Send it"),
    row("a", "text", "I’ll write "),
    row("a", "text", "it."),
    row("a", "step", JSON.stringify({ n: 1, title: "Send email", state: "going" })),
    row("a", "step", JSON.stringify({ n: 1, state: "asks", ask: "q" })),
    row("a", "text", "\n\nIt’s sent."),
    row("a", "step", JSON.stringify({ n: 1, state: "done" })),
    row("a", "step", JSON.stringify({ n: 2, title: "Add task", state: "going" })),
  ]).messages;
  assert.deepEqual(
    m.steps!.map((s) => [s.n, s.at, s.state]),
    [
      [1, 14, "done"],
      [2, 26, "going"],
    ],
  );
});

test("what a bot did on a computer can be read after a stop", () => {
  const [m, plain] = absorb(blank, [
    row("a", "user", "Look it up"),
    row("a", "computer", "private"),
    row("a", "tool", "Opening chrome…"),
    row("a", "tool", "Opening example.com…"),
    row("a", "cancelled", "Cancelled"),
    row("b", "user", "Hi"),
    row("b", "tool", "Searching the web…"),
  ]).messages;
  assert.deepEqual(m.did, ["Opening chrome", "Opening example.com"]);
  assert.equal(plain.did, undefined, "a chat reply keeps steps of its own");
});
