import { Pool, type PoolClient } from "pg";
import { PgBoss } from "pg-boss";
import { connection } from "./workspace.ts";
import { readFileSync } from "node:fs";
import { endings } from "./endings.ts";
import { standing, stepped, type Step } from "./steps.ts";
import { fallback, isHello } from "./hello.ts";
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
export const boss = new PgBoss({
  ...connection,
  useListenNotify: true,
  registerInstance: false,
});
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
    41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59,
    60, 61, 62, 63, 64, 66, 70, 74, 75, 76,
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
  // The initial bots were inserted before the default was introduced.
  if (fresh) await c.query("UPDATE bots SET auto_handoff=DEFAULT");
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
// Retry only an empty, tool-free greeting with no later request. A visible
// fragment stays in the thread and follows ordinary interruption recovery.
await transaction(async (c) => {
  const cut = await c.query(
    `SELECT r.id,r.reason='restart' AS again FROM runs r WHERE r.status='running' AND r.auth IN ${includedAuth} AND ${isHello}
     AND NOT EXISTS (SELECT FROM events WHERE run=r.id AND kind IN ('text','tool','step'))
     AND NOT EXISTS (SELECT FROM runs later JOIN events e ON e.run=later.id
       WHERE later.conversation=r.conversation AND e.kind='user'
         AND e.seq>(SELECT min(seq) FROM events WHERE run=r.id AND kind='user'))
     FOR UPDATE`,
  );
  for (const { id, again } of cut.rows) {
    // Restart the empty turn in any window that stayed open.
    await c.query(
      "DELETE FROM events WHERE run=$1 AND kind NOT IN ('user','spoken')",
      [id],
    );
    await c.query(
      `UPDATE events e SET seq=m.next FROM
 (SELECT seq,nextval('events_seq_seq') AS next FROM (SELECT seq FROM events WHERE run=$1 ORDER BY seq) o) m WHERE e.seq=m.seq`,
      [id],
    );
    await c.query("UPDATE runs SET status=$2,reason=$3 WHERE id=$1", [
      id,
      again ? "done" : "queued",
      again ? null : "restart",
    ]);
    if (again)
      await c.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'text',$2),($1,'done','completed')",
        [id, fallback],
      );
  }
});
// An email the person had just sent may have gone out. Its card says so.
await pool.query(
  `WITH cut AS (UPDATE drafts SET state='unsure',changed=now() WHERE state='sending' RETURNING run,step)
INSERT INTO events(run,kind,value) SELECT run,'step',json_build_object('n',step,'state','unsure')::text FROM cut`,
);
// A change that was on its way may have been made. Its chat says so, and its
// bot asks for a look.
const cut = new Map<string, Step[]>();
for (const { run, value } of (
  await pool.query(
    "SELECT e.run,e.value FROM events e JOIN runs r ON r.id=e.run WHERE e.kind='step' AND r.status='running' ORDER BY e.seq",
  )
).rows)
  cut.set(run, stepped(cut.get(run), value));
const unsure = [...cut.keys()].filter((run) =>
  cut.get(run)!.some((step) => standing(step, true) === "check"),
);
await pool.query(
  `WITH stale AS (UPDATE runs SET status='interrupted',reason=CASE WHEN id=ANY($2::uuid[]) THEN 'unconfirmed' ELSE 'restart' END WHERE status IN ('running','review') OR (status='queued' AND (auth NOT IN ${includedAuth} OR tool_request IS NOT NULL)) RETURNING id)
INSERT INTO events(run,kind,value) SELECT id,'interrupted',$1 FROM stale`,
  [endings.restart.text, unsure],
);
export async function stop() {
  await boss.stop({ graceful: false });
  lock.release(true);
  await pool.end();
}
