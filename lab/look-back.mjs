// node --import tsx lab/look-back.mjs [--bench]. Private Unix socket, no controller or accounts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import EmbeddedPostgres from "embedded-postgres";

// Run the actual history and search tools without opening a workspace.
const mocks = registerHooks({
  load(url, ctx, next) {
    const file = new URL(url).pathname.split("/controller/").at(-1);
    if (file === "workspace.ts") throw Error("Unexpected workspace access");
    const source = {
      "database.ts": "export const pool = {}",
      "integrations.ts":
        "export const currentLogin=null, read=null, usable=null",
      "permission-store.ts": "export const partFor=null",
    }[file];
    return source
      ? { shortCircuit: true, format: "module", source }
      : next(url, ctx);
  },
});
const { pool } = await import("../controller/database.ts");
const { history, returned } = await import("../controller/context.ts");
const { lookBack } = await import("../controller/toolbox.ts");
mocks.deregister();

async function isolation(c) {
  await c.query(`
    BEGIN;
    INSERT INTO runs(id,conversation,prompt,status,restricted,created)
    SELECT gen_random_uuid(),CASE WHEN label IN ('neighbor','otherteam') THEN 'scout' ELSE 'main' END,
      label,'done',label NOT IN ('ordinary','neighbor','current'),to_timestamp(n)
    FROM unnest(ARRAY['ordinary','handoff','team','hidden','child','neighbor',
      'wrongsource','wrongteam','current','greeting','side','round','otherteam']) WITH ORDINALITY t(label,n);
    INSERT INTO events(run,kind,value) SELECT id,'user','asked '||prompt FROM runs;
    INSERT INTO events(run,kind,value) SELECT id,'text','marker '||prompt FROM runs;
    INSERT INTO events(run,kind,value) SELECT id,'spoken','hello' FROM runs WHERE prompt='greeting';
    INSERT INTO handoffs(id,source,target,result)
      SELECT gen_random_uuid(),'main','scout',id FROM runs WHERE prompt IN ('handoff','side','round');
    INSERT INTO handoffs(id,source,target,child,result)
      SELECT gen_random_uuid(),'scout','main',child.id,result.id FROM runs child,runs result
      WHERE child.prompt='child' AND result.prompt='wrongsource';
    INSERT INTO handoffs(id,source,target) VALUES(gen_random_uuid(),'main','scout');
    INSERT INTO team_plans(id,source,goal,members,steps,state)
      SELECT id,CASE WHEN prompt='team' THEN 'main' ELSE 'scout' END,'goal','{}','[]','done'
      FROM runs WHERE prompt IN ('team','wrongteam','otherteam');
    INSERT INTO side_threads(id,conversation,name) VALUES(gen_random_uuid(),'main','side');
    UPDATE runs SET side_id=(SELECT id FROM side_threads) WHERE prompt='side';
    INSERT INTO rooms(name,members) VALUES('room','[]');
    INSERT INTO rounds(id,room,question,summary) SELECT gen_random_uuid(),id,'question',false FROM rooms;
    UPDATE runs SET round_id=(SELECT id FROM rounds),speaker='speaker' WHERE prompt='round';
  `);
  const current = (await c.query("SELECT id FROM runs WHERE prompt='current'"))
    .rows[0].id;
  // Even without the callers' outer chat filter a mismatched handoff or
  // team plan must not authorize a run from a different chat.
  assert.deepEqual(
    (await c.query(`SELECT r.prompt FROM runs r WHERE ${returned}`, ["scout"]))
      .rows,
    [{ prompt: "otherteam" }],
  );
  const prompts = async (auth) =>
    (await history("main", current, auth)).map((x) => x.prompt);
  assert.deepEqual(await prompts("chatgpt"), [
    "greeting",
    "asked team",
    "asked handoff",
    "ordinary",
  ]);
  assert.deepEqual(await prompts("none"), ["greeting", "ordinary"]);
  const search = lookBack("main", current);
  const hits = await search.run({ words: "marker" });
  assert.deepEqual(hits.match(/marker \w+/g), [
    "marker team",
    "marker handoff",
    "marker ordinary",
  ]);
  assert.equal(
    await search.run({ words: "wrongsource" }),
    "Nothing in this chat mentions that.",
  );
  assert.deepEqual(
    (await history("scout", current, "claude")).map((x) => x.prompt),
    ["asked otherteam", "neighbor"],
  );
  assert.deepEqual(
    (await lookBack("scout", current).run({ words: "marker" })).match(
      /marker \w+/g,
    ),
    ["marker otherteam", "marker neighbor"],
  );
  await c.query("ROLLBACK");
  console.log("History and search isolation passed");
}

const dir = mkdtempSync("/tmp/posse-look-");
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
    pool.query = c.query.bind(c);
    const migrations = new URL("../controller/migrations/", import.meta.url);
    for (const name of readdirSync(migrations).sort())
      if (name.endsWith(".sql"))
        await c.query(readFileSync(new URL(name, migrations), "utf8"));
    await isolation(c);
    if (process.argv.includes("--bench")) await benchmark(c);
  } finally {
    await c.end();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}

async function benchmark(c) {
  const current = randomUUID();
  const search = lookBack("main", current);
  // Warm up once, then report medians. Keep machine-dependent timings out of assertions.
  async function median(fn) {
    await fn();
    const times = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      await fn();
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[2].toFixed(2);
  }

  // Alternate ordinary and restricted turns. The other chat splits its
  // returns evenly between handoffs and teams.
  for (const [label, turns, handoffs, teams, other] of [
    ["small", 20, 0, 0, 0],
    ["few", 20, 2, 1, 0],
    ["none", 4000, 0, 0, 0],
    ["sparse", 4000, 2, 1, 0],
    ["busy", 4000, 2000, 0, 0],
    ["teams", 4000, 0, 2000, 0],
    ["skew", 20, 2, 1, 50000],
    ["skew (4k turns)", 4000, 2, 1, 50000],
    ["large", 16000, 8000, 0, 0],
    ["100k turns", 100000, 10, 5, 0],
  ]) {
    await c.query(`
      BEGIN;
      TRUNCATE runs,team_plans CASCADE;
      INSERT INTO runs(id,conversation,prompt,status,seen_status,created,restricted)
      SELECT gen_random_uuid(),'main','Summarize report '||i,'done','done',to_timestamp(i),i%2=0 AND i<=${2 * (handoffs + teams)}
      FROM generate_series(1,${turns}) i;
      INSERT INTO events(run,kind,value)
      SELECT id,'text','Quarterly planning notes for the meeting. '||i FROM runs CROSS JOIN generate_series(1,4) i;
      INSERT INTO handoffs(id,source,target,result)
      SELECT gen_random_uuid(),'main','scout',id FROM runs WHERE restricted ORDER BY created LIMIT ${handoffs};
      INSERT INTO team_plans(id,source,goal,members,steps,state)
      SELECT id,'main','goal','{}','[]','done' FROM runs WHERE restricted ORDER BY created LIMIT ${teams} OFFSET ${handoffs};
      INSERT INTO runs(id,conversation,prompt,status,seen_status,created,restricted)
      SELECT gen_random_uuid(),'scout','Other report '||i,'done','done',to_timestamp(i),true
      FROM generate_series(1,${other}) i;
      INSERT INTO handoffs(id,source,target,result)
      SELECT gen_random_uuid(),'scout','main',id FROM runs WHERE conversation='scout' AND created<=to_timestamp(${other / 2});
      INSERT INTO team_plans(id,source,goal,members,steps,state)
      SELECT id,'scout','goal','{}','[]','done' FROM runs WHERE conversation='scout' AND created>to_timestamp(${other / 2});
      ANALYZE runs; ANALYZE events; ANALYZE handoffs; ANALYZE team_plans;
    `);
    const past = await median(() => history("main", current, "chatgpt"));
    const look = await median(() => search.run({ words: "report" }));
    console.log(label, "history", past, "ms, lookBack", look, "ms");
    await c.query("ROLLBACK");
  }
}
