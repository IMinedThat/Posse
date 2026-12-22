import { Pool, type PoolClient } from "pg";
import { PgBoss } from "pg-boss";
import { connection } from "./workspace.ts";
import { readFileSync } from "node:fs";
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
export const boss = new PgBoss(connection);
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
  for (const version of [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
    22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40,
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
});
await pool.query(`
WITH stale AS (UPDATE runs SET status='interrupted' WHERE status IN ('running','review') OR (status='queued' AND (auth<>'none' OR tool_request IS NOT NULL)) RETURNING id)
INSERT INTO events(run,kind,value) SELECT id,'interrupted','Interrupted by restart. Review before resending.' FROM stale;
`);
export async function stop() {
  await boss.stop({ graceful: false });
  lock.release(true);
  await pool.end();
}
