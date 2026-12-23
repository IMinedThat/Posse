import { Client } from "pg";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

// The app never asks which engine runs a bot, so checks that need a certain one
// set it here, as a workspace made by an older version would have it.
export async function query(path, sql, values = []) {
  const db = new Client({
    host: "127.0.0.1",
    port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
    user: "postgres",
    database: "postgres",
    password: readFileSync(path + "password", "utf8"),
  });
  await db.connect();
  try {
    const { rows, rowCount } = await db.query(sql, values);
    return Object.assign(rows, { rowCount });
  } finally {
    await db.end();
  }
}
export async function setEngine(path, conversation, engine) {
  const done = await query(
    path,
    "UPDATE bots SET engine=$2 FROM conversations c WHERE c.bot=bots.id AND c.id=$1",
    [conversation, engine],
  );
  assert.equal(done.rowCount, 1);
}
export async function bot(request, id) {
  const { bots } = await (await request("/bots", { op: "list" })).json();
  return bots.find((b) => b.id === id);
}
