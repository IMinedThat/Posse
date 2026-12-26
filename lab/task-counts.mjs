// node --import tsx lab/task-counts.mjs (PLAN=1 prints each plan)
// Measure the actual counts query on a disposable Postgres Unix socket.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import EmbeddedPostgres from "embedded-postgres";

// Capture the SQL without starting the workspace database or job queue.
const hook = registerHooks({
  load(url, context, next) {
    if (new URL(url).pathname.endsWith("/controller/database.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source: "export const pool = { query: sql => ({ rows: [sql] }) }",
      };
    return next(url, context);
  },
});
const { tasks } = await import("../controller/tasks.ts");
hook.deregister();
const { body: sql } = await tasks({ op: "counts" });
assert.match(sql, /^SELECT count/);

const migrations = new URL("../controller/migrations/", import.meta.url);
const migration = (name) => readFileSync(new URL(name, migrations), "utf8");
const upgrade = migration("076.sql");

async function measure(c) {
  const {
    rows: [counts],
  } = await c.query(sql);
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    await c.query(sql);
    samples.push(performance.now() - start);
  }
  const { rows } = await c.query(
    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql,
  );
  const plan = rows[0]["QUERY PLAN"][0].Plan;
  if (process.env.PLAN) console.log(JSON.stringify(plan, null, 2));
  function scans(node) {
    return (node.Plans ?? []).reduce(
      (total, child) => total + scans(child),
      Number(node["Index Name"] === "task_attention"),
    );
  }
  return {
    counts,
    ms: samples.sort((a, b) => a - b)[4].toFixed(2),
    scans: scans(plan),
    hits: plan["Shared Hit Blocks"],
  };
}

async function exercise(c, size) {
  await c.query(
    `CREATE SCHEMA fixture_${size}; SET search_path = fixture_${size}`,
  );
  for (const file of readdirSync(migrations).sort()) {
    if (file === "076.sql") break;
    if (file.endsWith(".sql")) await c.query(migration(file));
  }
  await c.query(`
    INSERT INTO bots (id,name,engine) SELECT 'b'||i,'Bot '||i,'codex' FROM generate_series(1,9)i;
    INSERT INTO conversations (id,bot) SELECT 'b'||i,'b'||i FROM generate_series(1,9)i;
    INSERT INTO runs(id,conversation,prompt,status,seen_status,created)
      SELECT gen_random_uuid(),CASE WHEN i%10=0 THEN 'main' ELSE 'b'||(i%10) END,'Question '||i,'done','done',to_timestamp(i)
      FROM generate_series(1,${size})i;
    ALTER TABLE events DISABLE TRIGGER USER;
    INSERT INTO events(seq,run,kind,value)
      SELECT nextval('events_seq_seq'),r.id,kind,repeat('a',64)
      FROM runs r CROSS JOIN unnest(ARRAY['user','text','done']) kind;
    ALTER TABLE events ENABLE TRIGGER USER;
    ANALYZE events; ANALYZE conversations;`);
  const original = (
    await c.query("SELECT pg_get_indexdef('task_attention'::regclass) AS ddl")
  ).rows[0].ddl;
  // Restore the previous index between cases to time the same upgrade each time.
  async function compare(label, sparse = true) {
    await c.query("ANALYZE runs");
    const before = await measure(c);
    const start = performance.now();
    await c.query("BEGIN;\n" + upgrade + "\nCOMMIT");
    const cost = performance.now() - start;
    const after = await measure(c);
    console.log(
      `${size} ${label}: median ${before.ms} -> ${after.ms} ms, migration ${cost.toFixed(2)} ms, task_attention scans ${before.scans} -> ${after.scans}, buffer hits ${before.hits} -> ${after.hits}`,
    );
    assert.deepEqual(after.counts, before.counts);
    if (sparse && size === 50000) assert.equal(after.scans, 2);
    await c.query("DROP INDEX task_attention; " + original);
    return after.counts;
  }
  const read = await compare("read");
  assert.deepEqual(read, {
    working: 0,
    review: 0,
    current: {},
    activeRuns: {},
    ended: {},
    through: Number(
      (await c.query("SELECT max(seq) AS seq FROM events")).rows[0].seq,
    ),
    updated: [],
    updates: 0,
  });
  const {
    rows: [team],
  } = await c.query(`
    INSERT INTO runs(id,conversation,prompt,status,seen_status)
      VALUES(gen_random_uuid(),'main','Team','coordinating','coordinating') RETURNING id`);
  const coordinating = await compare("coordinating");
  assert.equal(coordinating.working, 1);
  assert.equal(coordinating.current.main, "coordinating");
  assert.equal(coordinating.activeRuns.main, team.id);
  await c.query(`
    INSERT INTO runs(id,conversation,prompt,status)
      SELECT gen_random_uuid(),'b'||i,'Active',s
      FROM unnest(ARRAY['queued','running','writing','review']) WITH ORDINALITY t(s,i)`);
  const active = await compare("active");
  assert.equal(active.working, 4);
  assert.equal(active.review, 1);
  assert.equal(active.updates, 0);
  await c.query(`
    DELETE FROM runs WHERE status<>'done';
    WITH failed AS (
      INSERT INTO runs(id,conversation,prompt,status,changed)
      SELECT gen_random_uuid(),'main','Result',s,to_timestamp(i)
      FROM unnest(ARRAY['error','expired','interrupted','done']) WITH ORDINALITY t(s,i)
      RETURNING id,status,changed)
    INSERT INTO events(run,kind,value) SELECT id,status,'Result' FROM failed ORDER BY changed`);
  const failures = await compare("unread failures");
  assert.equal(failures.updates, 4);
  assert.deepEqual(failures.updated, ["main"]);
  assert.equal(failures.ended.main.status, "done");
  assert.equal(failures.ended.main.failure, failures.through - 1);
  // A large backlog still needs processing. Let Postgres choose any plan here.
  await c.query(
    "UPDATE runs SET seen_status=NULL WHERE created<=to_timestamp($1)",
    [size / 2],
  );
  const backlog = await compare("half unread", false);
  assert.equal(backlog.updates, size / 2 + 4);
}

const dir = mkdtempSync("/tmp/posse-counts-");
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
    for (const size of [1000, 50000]) await exercise(c, size);
  } finally {
    await c.end();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}
