// node --import tsx lab/roster-preview.mjs [--bench]
// Disposable PostgreSQL on a private Unix socket, with the production schema.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import { isHello } from "../controller/hello.ts";
import { rosterQuery } from "../controller/roster.ts";

// Reference implementation aggregates the whole reply before truncating.
const previous = `SELECT c.id,c.generation,b.identity_revision,b.name,b.color,b.role_label,c.private_display,c.lifecycle,s.featured,s.welcomed,s.folders,s.workspace_id,s.revision AS layout_revision,b.avatar,b.engine,b.category,b.auth,b.model,b.remote_model,b.auto_model,
       latest.created,latest.preview
     FROM conversations c JOIN bots b ON c.bot=b.id CROSS JOIN roster_settings s
     LEFT JOIN LATERAL (
       SELECT r.created, CASE WHEN ${isHello} THEN left((SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text'),120)
         WHEN r.restricted AND r.status<>'schedule' THEN 'Inbox message'
         ELSE left(coalesce((SELECT string_agg(value,'' ORDER BY seq) FROM events
                             WHERE run=r.id AND kind='text'),r.prompt),120) END AS preview
       FROM runs r WHERE r.conversation=c.id AND r.round_id IS NULL AND r.side_id IS NULL
       ORDER BY r.created DESC,r.id DESC LIMIT 1
     ) latest ON true
     ORDER BY (s.featured=c.id) DESC,coalesce(c.placement,c.position),c.id`;

async function check(c) {
  await c.query("BEGIN");
  const empty = Array(300).fill("");
  const letters = Array.from({ length: 120 }, (_, i) =>
    String.fromCodePoint(0x1f300 + i),
  );
  const prompt = "🌱".repeat(130);
  for (const [kind, chunks, expected] of [
    ["public", [], "🌱".repeat(120)],
    ["public", empty, ""],
    [
      "public",
      [...empty, ...letters.flatMap((x) => [x, ""]), "extra"],
      letters.join(""),
    ],
    ["public", ["a".repeat(119), "🥝".repeat(5000)], "a".repeat(119) + "🥝"],
    ["hello", [], null],
    ["hello", empty, ""],
    ["hello", [...empty, "Hello", " there"], "Hello there"],
    ["mail", ["Private"], "Inbox message"],
    ["schedule", [], "🌱".repeat(120)],
    ["schedule", ["Scheduled"], "Scheduled"],
  ]) {
    const {
      rows: [{ id }],
    } = await c.query(
      `INSERT INTO runs(id,conversation,prompt,status,restricted,created)
       VALUES(gen_random_uuid(),'main',$1,$2,$3,clock_timestamp()) RETURNING id`,
      [prompt, kind === "schedule" ? "schedule" : "done", kind !== "public"],
    );
    await c.query("INSERT INTO events(run,kind,value) VALUES($1,'spoken',$2)", [
      id,
      kind,
    ]);
    await c.query(
      `INSERT INTO events(run,kind,value) SELECT $1,'text',chunk FROM unnest($2::text[]) chunk`,
      [id, chunks],
    );
    // Fail on reading the body even if the final label would hide it.
    if (kind === "mail")
      await c.query(`
        CREATE FUNCTION pg_temp.forbidden() RETURNS text STABLE LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'Read restricted text'; END $$;
        CREATE TEMP VIEW events AS
          SELECT seq,run,kind,CASE WHEN kind='text' THEN pg_temp.forbidden() ELSE value END AS value
          FROM public.events`);
    const { rows } = await c.query(rosterQuery);
    if (kind === "mail") await c.query("DROP VIEW pg_temp.events");
    assert.deepEqual(rows, (await c.query(previous)).rows);
    assert.equal(rows.find((r) => r.id === "main").preview, expected, kind);
    assert.equal(rows.find((r) => r.id === "scout").preview, null);
  }
  await c.query("UPDATE conversations SET lifecycle='deleted' WHERE id='main'");
  assert.deepEqual(
    (await c.query(rosterQuery)).rows,
    (await c.query(previous)).rows,
  );
  await c.query("ROLLBACK");
  console.log("Roster previews passed");
}

async function benchmark(c, bots, chunks, size) {
  await c.query("BEGIN");
  await c.query(`
    INSERT INTO bots (id,name,engine) SELECT 'b'||i,'Bot '||i,'codex' FROM generate_series(1,${bots - 2}) i;
    INSERT INTO conversations (id,bot) SELECT 'b'||i,'b'||i FROM generate_series(1,${bots - 2}) i;
    INSERT INTO runs(id,conversation,prompt,status,seen_status,created)
      SELECT gen_random_uuid(),id,'Question '||i,'done','done',to_timestamp(i)
      FROM conversations CROSS JOIN generate_series(1,100) i;
    ALTER TABLE events DISABLE TRIGGER USER;
    INSERT INTO events(seq,run,kind,value)
      SELECT nextval('events_seq_seq'),r.id,'text',repeat('x',${size})
      FROM runs r CROSS JOIN generate_series(1,${chunks}) i
      WHERE r.created=to_timestamp(100) ORDER BY r.id,i;
    ALTER TABLE events ENABLE TRIGGER USER;
    ANALYZE runs; ANALYZE events; ANALYZE bots; ANALYZE conversations`);
  const queries = [previous, rosterQuery];
  const times = [[], []];
  for (let i = 0; i < 10; i++) {
    const results = [];
    for (const index of [i % 2, 1 - (i % 2)]) {
      const start = performance.now();
      results[index] = (await c.query(queries[index])).rows;
      if (i) times[index].push(performance.now() - start);
    }
    assert.equal(results[0].length, bots);
    assert.deepEqual(results[1], results[0]);
  }
  const [before, after] = times.map((t) =>
    t.sort((a, b) => a - b)[4].toFixed(2),
  );
  console.log({ bots, chunks, size, before, after });
  await c.query("ROLLBACK");
}

const dir = mkdtempSync("/tmp/posse-roster-");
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
    const migrations = new URL("../controller/migrations/", import.meta.url);
    for (const file of readdirSync(migrations)
      .filter((f) => f.endsWith(".sql"))
      .sort())
      await c.query(readFileSync(new URL(file, migrations), "utf8"));
    await check(c);
    if (process.argv.includes("--bench")) {
      console.log("Median milliseconds over nine warm queries");
      for (const fixture of [
        [2, 0, 0],
        [3, 1, 5],
        [10, 100, 5],
        [100, 1, 5],
        [100, 500, 5],
        [100, 2000, 5],
        [100, 2, 5000],
        [10, 120, 5000],
        [250, 1500, 8],
      ])
        await benchmark(c, ...fixture);
    }
  } finally {
    await c.end();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}
