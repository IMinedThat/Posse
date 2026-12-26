// node --import tsx lab/usage-history.mjs. Disposable Postgres on a private
// Unix socket only. No controller, account, model, or TCP listener.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import { usageHistory } from "../controller/usage-history.ts";
import { calendar, series, display, groups } from "../ui/usage-data.ts";
process.env.TZ = "Europe/Paris";
for (const [date, hours] of [
  ["2026-03-29", 23],
  ["2026-10-25", 25],
]) {
  const day = calendar("Day", Date.parse(date));
  assert.equal(day.labels.length, hours);
  assert.equal(new Set(day.detail).size, hours);
}
assert.equal(calendar("Month", Date.parse("2024-03-31"), -1).labels.length, 29);
assert.equal(
  new Date(calendar("Week", Date.parse("2026-12-27")).edges[0]).getDay(),
  1,
);
const dir = mkdtempSync("/tmp/posse-usage-");
const db = new EmbeddedPostgres({
  databaseDir: dir + "/db",
  postgresFlags: ["-c", "listen_addresses=", "-k", dir],
  onLog: () => {},
});
try {
  await db.initialise();
  await db.start();
  const c = db.getPgClient("postgres", dir);
  await c.connect();
  try {
    await c.query(`
 CREATE TEMP TABLE bots(id text,name text);
 CREATE TEMP TABLE conversations(id text,bot text,lifecycle text);
 CREATE TEMP TABLE runs(id int,conversation text,created timestamptz,model text default 'tiny',auth text default 'none',restricted boolean default false,team_task text,side_id uuid,round_id uuid,input_tokens int,output_tokens int,cached_tokens int,estimated_usd numeric);
 CREATE TEMP TABLE deliveries(run int,routine text,name text);
 CREATE TEMP TABLE handoffs(child int,result int);
 INSERT INTO bots VALUES ('a','Twin'),('b','Twin'),('c','Gone');
 INSERT INTO conversations SELECT id,id,case when id='c' then 'deleted' else 'active' end FROM bots;
 INSERT INTO runs(id,conversation,created) SELECT n,case when n=5 then 'b' when n=6 then 'c' else 'a' end,to_timestamp(n) FROM generate_series(0,8)n;
 UPDATE runs SET auth='api-key' WHERE id IN (1,2);
 UPDATE runs SET input_tokens=8,output_tokens=2,cached_tokens=4,estimated_usd=.000012 WHERE id=1;
 UPDATE runs SET restricted=true WHERE id>2;
 UPDATE runs SET model=null WHERE id=7;
 INSERT INTO deliveries VALUES(3,'schedule','Breakfast');
 INSERT INTO handoffs VALUES(4,5),(9,5);
 `);
    const edges = [1000, 3000, 8000];
    const load = (all) => usageHistory(c, "a", { edges, all });
    for (const bad of [[1, 1], [2, 1], [1, 1e10], [1, NaN], []])
      assert.equal(
        (await usageHistory(c, "a", { edges: bad, all: true })).status,
        400,
      );
    const rows = (await load(true)).body.rows;
    assert.deepEqual(
      rows.map((r) => [r.bucket, r.source, r.runs]),
      [
        [0, "Person", 2],
        [1, "Routines", 1],
        [1, "Delegated", 1],
        [1, "Delegated", 1],
      ],
    );
    assert.equal((await load(false)).body.rows.length, 3);
    for (const group of groups) {
      const { total, list } = series(rows, 2, group);
      assert.equal(total.sum.runs, 5);
      assert.equal(display(total.sum, "API cost"), "$0.000012*");
      assert.equal(display(total.sum, "Tokens"), "10*");
      assert.equal(display(total.bins[1], "Tokens"), "Unknown");
      assert.equal(display(total.bins[1], "API cost"), "—");
      assert.equal(new Set(list.map((s) => s.name)).size, list.length);
    }
    console.log("Usage history passed");
  } finally {
    await c.end();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}
