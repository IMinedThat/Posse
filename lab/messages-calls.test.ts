import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hook = registerHooks({
  load(url, context, next) {
    if (new URL(url).pathname.endsWith("/controller/database.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source: "export const pool = {}, transaction = null",
      };
    return next(url, context);
  },
});
const { plain } = await import("../controller/routines.ts");
const { handoffs, wroteIn } = await import("../controller/call-handoffs.ts");
const { pool } = await import("../controller/database.ts");
hook.deregister();

test("the shared validation for spoken requests caps the untrimmed text", () => {
  const full = "x".repeat(4000);
  assert.ok(plain(full));
  assert.ok(!plain(full + " "));
  assert.ok(!plain("  /command"));
  assert.ok(!plain(" "));
  assert.ok(!plain(1));
});

test("call results use the text of one run in event order", async () => {
  Object.assign(pool, {
    query(sql: string, [run]: string[]) {
      assert.match(sql, /coalesce\(string_agg\(value,'' ORDER BY seq\),''\)/);
      assert.match(sql, /WHERE run=\$1 AND kind='text'/);
      return { rows: [{ text: run === "empty" ? "" : "  First. Second.\n" }] };
    },
  });
  assert.equal(await wroteIn("empty"), "");
  assert.equal(await wroteIn("answer"), "First. Second.");
});

test("email and task handoffs report the same cards and step details", async () => {
  const args = { to: "ana@example.test", subject: "Visit", body: "See you." };
  let drafts = 0,
    steps = 0;
  let state = "open";
  Object.assign(pool, {
    query(sql: string, values: string[]) {
      assert.deepEqual(values, ["run"]);
      if (sql.includes("FROM drafts")) {
        drafts++;
        return {
          rows: state ? [{ action: "EMAIL", state, step: 1, args }] : [],
        };
      }
      if (sql.includes("kind='step'")) {
        steps++;
        return {
          rows: [{ value: JSON.stringify({ n: 1, needs: "mailbox" }) }],
        };
      }
      if (sql.includes("kind='text'"))
        return { rows: [{ text: "  Which day?  " }] };
      if (sql.includes("FROM call_jobs")) return { rows: [] };
      assert.fail(sql);
    },
  });
  const result = (kind: string) => handoffs[kind].outcome("run", "email", true);
  for (state of [
    "open",
    "replaced",
    "sent",
    "discarded",
    "sending",
    "unsure",
  ]) {
    drafts = steps = 0;
    const direct = await result("email");
    if (state === "open") {
      assert.match(direct.news, /new version.*needs a mailbox/);
      assert.match(direct.aloud!, /Visit.*See you/);
    }
    assert.deepEqual(await result("task"), direct, state);
    assert.deepEqual([drafts, steps], [2, 2]);
  }
  state = "";
  for (const kind of ["email", "task"]) {
    const answer = await result(kind);
    assert.equal(answer.news, "Which day?");
    assert.ok(answer.asks);
  }
});
