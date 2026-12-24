import { Pool, type PoolClient } from "pg";
import { PgBoss } from "pg-boss";
import { connection } from "./workspace.ts";
import { readFileSync } from "node:fs";
import { includedAuth } from "./providers.ts";
import { report } from "./news.ts";
export const pool = new Pool(connection);
pool.on("error", () => console.error("Database connection lost"));
// Prevent a second controller from treating live work as interrupted.
const lock = await pool.connect();
if (
  !(await lock.query("SELECT pg_try_advisory_lock(43725109) AS acquired"))
    .rows[0].acquired
)
  throw Error("This workspace already has a controller");
lock.on("error", () => {
  console.error("Workspace lock lost. Restart Posse.");
  process.exit(1);
});
// This connection lasts as long as the workspace is open, so it also listens.
lock.on("notification", ({ payload }) => report(payload ?? ""));
await lock.query("LISTEN posse_chat");
// Work wakes its bot by itself. Asking the queue is only the fallback.
export const boss = new PgBoss({ ...connection, useListenNotify: true });
boss.on("error", () => console.error("Queue unavailable"));
await boss.start();

export async function transaction<T>(fn: (client: PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
await transaction(async (c) => {
  await c.query(
    "CREATE TABLE IF NOT EXISTS migrations(version integer PRIMARY KEY)",
  );
  const fresh = (
    await c.query("SELECT to_regclass('public.bots') IS NULL AS n")
  ).rows[0].n;
  for (const version of [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
    22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40,
    41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54,
  ]) {
    const applied = await c.query(
      "INSERT INTO migrations VALUES($1) ON CONFLICT DO NOTHING",
      [version],
    );
    if (applied.rowCount)
      await c.query(
        readFileSync(
          new URL(
            "./migrations/" + String(version).padStart(3, "0") + ".sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
  }
  // A new workspace starts with one main bot and a short welcome. The live
  // checks need the two starters that older workspaces have.
  if (
    fresh &&
    (process.env.TEST_WORKSPACE !== "1" || process.env.TEST_FIRST_RUN === "1")
  ) {
    await c.query("DELETE FROM conversations WHERE id='scout'");
    await c.query("DELETE FROM bots WHERE id='scout'");
    await c.query("UPDATE roster_settings SET welcomed=false");
  }
});
await pool.query(`
WITH stale AS (UPDATE runs SET status='interrupted' WHERE status IN ('running','review') OR (status='queued' AND (auth NOT IN ${includedAuth} OR tool_request IS NOT NULL)) RETURNING id)
INSERT INTO events(run,kind,value) SELECT id,'interrupted','Interrupted by restart. Review before resending.' FROM stale;
`);
export async function stop() {
  await boss.stop({ graceful: false });
  lock.release(true);
  await pool.end();
}
