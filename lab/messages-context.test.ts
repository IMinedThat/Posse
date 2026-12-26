import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Load the context builder without opening a workspace.
const hook = registerHooks({
  load(url, context, next) {
    const path = new URL(url).pathname;
    if (path.endsWith("/controller/database.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source: "export const pool = {}",
      };
    if (path.endsWith("/controller/permission-store.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source: 'export const partFor = () => "allow"',
      };
    return next(url, context);
  },
});
const { conversationFor } = await import("../controller/context.ts");
const { pool } = await import("../controller/database.ts");
hook.deregister();

test("earlier picture descriptions agree with what the model receives", async () => {
  const turns = ["recent", "older"];
  const files = ["bad", "one", "two", "three", "four", "five"].map((id, i) => ({
    id,
    turn: turns[i < 2 ? 0 : 1],
    name: id + ".png",
    body: "",
  }));
  files.push({
    id: "note",
    turn: "older",
    name: "note.txt",
    body: "Keep these words.",
  });
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  Object.assign(pool, {
    query(sql: string, [id]: string[]) {
      if (sql.includes("FROM uploads u")) return { rows: files };
      assert.match(sql, /SELECT name,original FROM uploads/);
      return {
        rows: [
          {
            name: id + ".png",
            original: id === "bad" ? Buffer.alloc(4_000_001) : pixel,
          },
        ],
      };
    },
  });
  const history = turns.map((id) => ({ id, prompt: id, reply: "" }));
  const [older, recent] = await conversationFor("chat", "api-key", history, {
    id: "now",
    text: "Review.",
  });
  assert.equal(older.images?.length, 3);
  assert.equal(recent.images?.length, 1);
  assert.match(older.content, /Keep these words/);
  for (const [message, omitted] of [
    [older, "five"],
    [recent, "bad"],
  ] as const) {
    assert.ok(message.content.includes(`“${omitted}.png” isn’t included`));
    assert.equal(
      message.content.match(/You can see it/g)?.length,
      message.images?.length,
    );
  }

  history[1].prompt = "x".repeat(21_000);
  const clipped = await conversationFor("chat", "api-key", history, {
    id: "now",
    text: "Review.",
    cut: "Older chat was shortened.",
  });
  assert.ok(
    clipped.slice(0, -1).reduce((n, m) => n + m.content.length, 0) <= 20_000,
  );
  assert.match(clipped.at(-1)!.content, /Older chat was shortened/);
});
