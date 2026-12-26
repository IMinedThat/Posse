// node --import tsx lab/task-list.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import EmbeddedPostgres from "embedded-postgres";

// Exercise the controller on a disposable Unix socket without opening a workspace.
const hook = registerHooks({
  load(url, context, next) {
    if (new URL(url).pathname.endsWith("/controller/database.ts"))
      return {
        shortCircuit: true,
        format: "module",
        source: "export const pool = {}",
      };
    return next(url, context);
  },
});
const { tasks } = await import("../controller/tasks.ts");
const { pool } = await import("../controller/database.ts");
hook.deregister();

async function pages(input) {
  const items = [];
  let before;
  for (;;) {
    const { status, body } = await tasks({ op: "list", ...input, before });
    assert.equal(status, 200);
    items.push(...body.items);
    if (!body.more) return items;
    assert.equal(body.items.length, 30);
    assert.ok(items.length < 100);
    const { id, stamp } = items.at(-1);
    before = { id, stamp };
  }
}

const dir = mkdtempSync("/tmp/posse-list-");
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
    for (const file of readdirSync(migrations).sort())
      if (file.endsWith(".sql"))
        await c.query(readFileSync(new URL(file, migrations), "utf8"));

    // Tie every timestamp and overlap deliveries, schedules and group replies.
    await c.query(`
      INSERT INTO rooms(name,members) VALUES ('Planning','[]');
      INSERT INTO rounds(id,room,question,summary)
        SELECT gen_random_uuid(),id,'Where?',false FROM rooms;
      INSERT INTO runs(id,conversation,prompt,status,changed,round_id,restricted,speaker,model)
        SELECT gen_random_uuid(),CASE WHEN i IN (1,70) THEN 'scout' ELSE 'main' END,
          'Turn '||i,CASE WHEN i%2=0 THEN 'schedule' ELSE 'done' END,now(),
          CASE WHEN i<=35 OR i=72 THEN (SELECT id FROM rounds) END,i<=35 OR i=72,'Planner','demo'
        FROM generate_series(1,72)i;
      INSERT INTO deliveries(routine,due,name,run)
        SELECT gen_random_uuid(),now(),'Check',id FROM runs WHERE status='done' AND prompt<>'Turn 71';
      INSERT INTO side_threads(id,conversation,name) VALUES (gen_random_uuid(),'main','Side');
      UPDATE runs SET side_id=(SELECT id FROM side_threads) WHERE prompt='Turn 72';
      UPDATE conversations SET lifecycle='archived' WHERE id='scout';
      INSERT INTO events(run,kind,value)
        SELECT id,'text','blue' FROM runs WHERE prompt IN ('Turn 1','Turn 36');
      INSERT INTO events(run,kind,value)
        SELECT id,'text','berry' FROM runs WHERE prompt IN ('Turn 1','Turn 36');
      INSERT INTO uploads(id,conversation,name,original,turn,searchable)
        SELECT gen_random_uuid(),conversation,'report','',id,'blueberry' FROM runs WHERE prompt IN ('Turn 2','Turn 37');
    `);
    const all = await pages({});
    assert.equal(all.length, 70);
    assert.equal(new Set(all.map(({ id }) => id)).size, 70);
    for (const [source, count] of [
      ["Group", 35],
      ["Routine", 34],
      ["Chat", 1],
    ]) {
      const expected = all.filter((item) => item.source === source);
      assert.equal(expected.length, count);
      assert.deepEqual(await pages({ source }), expected);
    }
    const query = "BLUEBERRY";
    assert.equal((await pages({ source: "Group", query })).length, 2);
    assert.equal(
      (await pages({ source: "Group", query, bot: "scout" })).length,
      1,
    );
    assert.equal((await pages({ source: "Routine", query })).length, 2);
    assert.deepEqual(await pages({ source: "Routine", bot: "scout" }), []);
    console.log(
      "Task source precedence, tied pages, visibility and search passed",
    );
  } finally {
    await c.end();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}
