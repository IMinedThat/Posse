// node lab/replay-cost.mjs (PLAN=1 to print query plans). Private Unix socket only.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

// Exercise the literal used by /events without starting the HTTP worker.
// Compare against the unbounded event join with the same revision branches.
const worker = readFileSync("controller/worker.ts", "utf8");
const query = worker.match(
  /`(WITH matching AS NOT MATERIALIZED [^`]+AS stream ORDER BY seq LIMIT 200)`/,
)[1];
const revisions = query.slice(query.indexOf("UNION ALL SELECT reset_seq"));
const original = `SELECT * FROM (
  SELECT events.*,CASE WHEN kind='user' THEN runs.created END AS created,
    CASE WHEN kind='user' AND model IS NOT NULL THEN json_build_object('auth',auth,'model',model)::text END AS source
  FROM events JOIN runs ON runs.id=run
  WHERE conversation=$2 AND round_id IS NULL AND side_id IS NULL AND seq>$1
  ${revisions}`;

async function check(c) {
  async function page(label, bot = "main", cursor = -1) {
    const times = [[], []];
    let expected;
    for (let i = 0; i < 8; i++) {
      for (const j of i % 2 ? [1, 0] : [0, 1]) {
        const sql = [original, query][j];
        const start = performance.now();
        const { rows } = await c.query(sql, [cursor, bot]);
        if (i) times[j].push(performance.now() - start);
        expected ??= rows;
        assert.deepEqual(rows, expected, label);
        if (!i && process.env.PLAN) {
          const plan = await c.query("EXPLAIN (ANALYZE, BUFFERS) " + sql, [
            cursor,
            bot,
          ]);
          console.log(plan.rows.map((r) => r["QUERY PLAN"]).join("\n"));
        }
      }
    }
    console.log(
      label,
      expected.length,
      ...times.map((a) => a.sort((x, y) => x - y)[3].toFixed(2)),
    );
  }

  async function replay(sql, bot) {
    const all = [];
    let cursor = -1;
    const start = performance.now();
    for (;;) {
      const { rows } = await c.query(sql, [cursor, bot]);
      for (const row of rows) {
        assert(Number.isInteger(row.seq) && row.seq > cursor);
        cursor = row.seq;
        all.push(row);
      }
      if (rows.length < 200) break;
    }
    return { all, ms: (performance.now() - start).toFixed(1) };
  }
  async function compare(label, bot, expected) {
    const before = await replay(original, bot);
    const after = await replay(query, bot);
    assert.deepEqual(after.all, before.all);
    assert.equal(after.all.length, expected);
    console.log(label, expected, before.ms, after.ms);
  }

  console.log(
    "case, rows, original ms, current ms (median of 7 for pages, total for replay)",
  );
  await page("small");
  await c.query(`
    INSERT INTO bots (id,name,engine) VALUES ('other','Other','codex');
    INSERT INTO conversations (id,bot) VALUES ('other','other');
    INSERT INTO runs(id,conversation,prompt,status,seen_status,created)
      SELECT gen_random_uuid(),CASE WHEN i%2=0 THEN 'main' ELSE 'other' END,'Question '||i,'done','done',to_timestamp(i)
      FROM generate_series(1,10000)i;
    ALTER TABLE events DISABLE TRIGGER USER;
    INSERT INTO events(seq,run,kind,value)
      SELECT nextval('events_seq_seq'),r.id,CASE WHEN i=1 THEN 'user' WHEN i=8 THEN 'done' ELSE 'text' END,repeat('a',64)
      FROM runs r CROSS JOIN generate_series(1,8)i ORDER BY r.created,i;
    ALTER TABLE events ENABLE TRIGGER USER;
    ANALYZE;`);
  const last = (await c.query("SELECT max(seq) AS seq FROM events")).rows[0]
    .seq;
  await page("first");
  await page("middle", "main", Math.floor(last / 2));
  await page("idle", "main", last);
  await page("empty", "scout");
  await page("max cursor", "main", 2147483647);
  await compare("interleaved replay", "main", 40003);

  // All matches at the far end of the sequence index, then the opposite.
  for (const n of [20, 100, 500, 5000]) {
    await c.query(
      "UPDATE runs SET conversation=CASE WHEN created>to_timestamp($1) THEN 'other' ELSE 'main' END",
      [10000 - n],
    );
    await c.query("ANALYZE runs");
    await page("late " + n, "other");
    if (n === 20) {
      await page("dense");
      await compare("sparse replay", "other", 163);
    }
    if (n === 5000) await page("empty tail", "main", last - 40000);
  }

  await c.query(`
    UPDATE runs SET conversation=CASE WHEN extract(epoch FROM created)::int % 50=0 THEN 'other' ELSE 'main' END;
    ANALYZE runs;`);
  await compare("scattered replay", "other", 1603);

  // Put the five revisions across a page boundary. Leave a large sequence
  // gap, then add a late event to the same run and a hidden side reply.
  await c.query(`
    INSERT INTO runs(id,conversation,prompt,status,model)
      VALUES(gen_random_uuid(),'scout','fixture','done','test');
    INSERT INTO events(run,kind,value)
      SELECT id,'user','x' FROM runs,generate_series(1,199) WHERE conversation='scout';
    UPDATE conversations SET reset_seq=-1,file_revision=-1,generation=-1 WHERE id='scout';
    UPDATE bots SET identity_revision=-1,effort_revision=-1 WHERE id='scout';
    SELECT nextval('events_seq_seq') FROM generate_series(1,4096);
    INSERT INTO events(run,kind,value) SELECT id,'text','late' FROM runs WHERE conversation='scout';
    INSERT INTO side_threads(id,conversation,name) VALUES(gen_random_uuid(),'scout','side');
    WITH hidden AS (INSERT INTO runs(id,conversation,prompt,status,side_id)
      SELECT gen_random_uuid(),'scout','side','done',id FROM side_threads RETURNING id)
    INSERT INTO events(run,kind,value) SELECT id,'text','hidden' FROM hidden;`);
  await compare("revision replay", "scout", 205);
  await page("revisions after cursor", "scout", last);
}

const dir = mkdtempSync("/tmp/posse-pages-");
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
    const migrations = "controller/migrations";
    for (const f of readdirSync(migrations)
      .filter((f) => f.endsWith(".sql"))
      .sort())
      await c.query(readFileSync(migrations + "/" + f, "utf8"));
    await check(c);
  } finally {
    await c.end();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}
