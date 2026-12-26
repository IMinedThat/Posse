import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { isolate, pool } from "./runtime-fixtures.ts";

isolate("./database.ts", "./connected-apps.ts");
const { editKnowledge } = await import("../controller/knowledge.ts");
const { read } = await import("../controller/integrations.ts");
const { root } = await import("../controller/workspace.ts");

test("only successful edits hide prompts for the original fact", async () => {
  const hidden: unknown[] = [];
  pool.query = async (sql, params) => {
    if (sql.startsWith("SELECT c.id"))
      return { rows: [{ id: "bot", identity_revision: 1 }], rowCount: 1 };
    if (
      (sql.startsWith("SELECT") && sql.includes("FROM knowledge")) ||
      sql.startsWith("DELETE FROM knowledge")
    )
      return { rows: [{ recipients: [], note: "original" }], rowCount: 1 };
    if (sql.startsWith("UPDATE runs SET suggestion_hidden"))
      hidden.push(params[1]);
    if (sql.startsWith("INSERT INTO knowledge") && params[2] === "duplicate")
      return { rowCount: 0, rows: [] };
    return { rowCount: sql.startsWith("SELECT") ? 0 : 1, rows: [] };
  };
  const edit = (note: string, op = "correctFact") =>
    editKnowledge("bot", { op, id: "fact", revision: 1, note });
  assert.equal((await edit(" ")).status, 400);
  assert.equal((await edit("duplicate")).status, 409);
  assert.deepEqual(hidden, []);
  assert.equal((await edit("replacement")).status, 200);
  assert.deepEqual(hidden.sort(), ["original", "replacement"]);
  hidden.length = 0;
  assert.equal((await edit("", "forgetFact")).status, 200);
  assert.deepEqual(hidden, ["original"]);
});

test("a failed commit releases only its own integration read", async () => {
  const template = {
    engine: "local",
    provider: "clock",
    url: "",
    tool: "now",
    pin: "",
  };
  const row = { ...template, id: "clock", revision: "one", generation: 1 };
  writeFileSync(root + "/integration-clock-one.json", JSON.stringify(template));
  pool.query = async () => ({ rows: [row], rowCount: 1 });
  const run = () => read("bot", row);
  pool.commit = async () => {
    pool.commit = async () => {
      throw Error("Concurrent commit");
    };
    await assert.rejects(run(), /busy/);
    await assert.rejects(run(), /busy/);
    throw Error("Commit failed");
  };
  await assert.rejects(run(), /Commit failed/);
  pool.commit = async () => {
    throw Error("Retried commit");
  };
  await assert.rejects(run(), /Retried commit/);
});
