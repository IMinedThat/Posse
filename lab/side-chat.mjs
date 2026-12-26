// node --import tsx lab/side-chat.mjs
// Add --browser for hidden Chromium recovery checks.
// Exercise the real read handler and UI refresh against disposable Postgres.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import { refreshSide, sidePollDelay } from "../ui/side-chat.ts";

const dir = mkdtempSync("/tmp/posse-side-");
process.env.TEST_WORKSPACE = "1";
process.env.TEST_RUN = randomUUID();
process.env.PERSONAL_AI_DATA = dir;
delete process.env.COMPOSE_TRIAL;
const { connection } = await import("../controller/workspace.ts");
connection.host = dir;
const db = new EmbeddedPostgres({
  ...connection,
  databaseDir: dir + "/db",
  postgresFlags: ["-c", "listen_addresses=", "-k", dir],
  onLog: () => {},
});

try {
  await db.initialise();
  await db.start();
  const { pool, stop } = await import("../controller/database.ts");
  try {
    const { threads } = await import("../controller/threads.ts");
    const thread = randomUUID(),
      other = randomUUID(),
      anchor = randomUUID();
    const request = (after, bot = "main", id = thread) =>
      threads(bot, { op: "read", thread: id, after }, assert.fail);
    async function read(after) {
      const result = await request(after);
      assert.equal(result.status, 200);
      return result.body;
    }
    await pool.query(
      `INSERT INTO side_threads(id,conversation,name)
      VALUES ($1,'main','Side'),($2,'main','Other')`,
      [thread, other],
    );
    await pool.query(
      `INSERT INTO runs(id,conversation,prompt,status,created)
      VALUES ($1,'main','Anchor','done',to_timestamp(0))`,
      [anchor],
    );
    await pool.query(
      "UPDATE side_threads SET anchor=$1,context_ids=ARRAY[$1::uuid] WHERE id=$2",
      [anchor, thread],
    );
    const foreign = randomUUID();
    await pool.query(
      `INSERT INTO runs(id,conversation,prompt,status,side_id)
      VALUES ($1,'main','Private','done',$2)`,
      [foreign, other],
    );

    const append = (id, value) =>
      pool.query("INSERT INTO events(run,kind,value) VALUES($1,'text',$2)", [
        id,
        value,
      ]);
    console.log("Turns, reply state, full read, incremental read (medians)");
    for (const size of [5, 2000]) {
      await pool.query("DELETE FROM runs WHERE side_id=$1", [thread]);
      await pool.query(
        `INSERT INTO runs(id,conversation,prompt,status,created,side_id,restricted)
        SELECT gen_random_uuid(),'main','Question '||i,CASE WHEN i=$2 THEN 'running' ELSE 'done' END,
        to_timestamp(i),$1,true FROM generate_series(1,$2::int)i`,
        [thread, size],
      );
      await pool.query(
        `INSERT INTO events(run,kind,value)
        SELECT id,'text',repeat('x',128) FROM runs CROSS JOIN generate_series(1,8) WHERE side_id=$1`,
        [thread],
      );
      await pool.query("ANALYZE");
      const initial = await refreshSide({ items: [] }, read);
      assert.equal(initial.items.length, size + 1);
      assert.equal(initial.items[0].anchor, true);
      assert.equal(initial.items[0].id, anchor);
      const last = initial.after;
      for (const active of [false, true]) {
        const samples = [[], []];
        for (let i = 0; i < 8; i++) {
          if (active) await append(last, "y".repeat(32));
          const bodies = [];
          for (const [j, cursor] of [undefined, last].entries()) {
            const start = performance.now();
            const body = await read(cursor);
            const ms = performance.now() - start;
            if (i)
              samples[j].push({
                ms,
                bytes: Buffer.byteLength(JSON.stringify(body)),
              });
            bodies.push(body);
          }
          assert.equal(bodies[1].items.length, 1);
          assert.deepEqual(bodies[1].items[0], bodies[0].items.at(-1));
          assert.equal(
            bodies[1].items[0].reply.length,
            1024 + (active ? (i + 1) * 32 : 0),
          );
        }
        const median = (a) => a.sort((x, y) => x - y)[3];
        console.log(
          size,
          active ? "growing" : "stalled",
          ...samples.map((s) => [
            median(s.map((v) => v.ms)).toFixed(3) + " ms",
            median(s.map((v) => v.bytes)) + " bytes",
          ]),
        );
      }
    }

    // A failed first read leaves the error visible without starting a timer.
    const empty = { items: [] };
    await assert.rejects(
      refreshSide(empty, async () => {
        throw Error("Unavailable");
      }),
      /Unavailable/,
    );
    assert.equal(sidePollDelay(empty, true), undefined);
    const first = await refreshSide(empty, read);
    const warm = await refreshSide(first, read);
    assert.equal(warm.items[0], first.items[0]);
    assert.equal(sidePollDelay(first, false), 500);
    const { after } = first;
    assert.deepEqual((await request(after, "scout")).body, {
      items: [],
      after: null,
    });
    assert.equal((await request("bad")).status, 400);
    for (const stale of [randomUUID(), foreign, anchor])
      assert.deepEqual(await read(stale), await read());
    // The controller can only queue a new reply after the active one settles.
    await assert.rejects(
      pool.query(
        "INSERT INTO runs(id,conversation,prompt,status,side_id) VALUES(gen_random_uuid(),'main','Second','queued',$1)",
        [thread],
      ),
      { code: "23505", constraint: "one_turn" },
    );

    // A call card is already 'done' while its recap can still change.
    const { advanceCalls } = await import("../controller/calls.ts");
    const recap = randomUUID();
    await pool.query("UPDATE runs SET selection='Voice chat' WHERE id=$1", [
      anchor,
    ]);
    await pool.query(
      "INSERT INTO calls(id,conversation,card,ended,note) VALUES($1,'main',$2,now(),'Late recap')",
      [other, anchor],
    );
    await pool.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'call','{}')",
      [anchor],
    );
    await pool.query(
      "INSERT INTO runs(id,conversation,prompt,status) VALUES($1,'main','Recap','error')",
      [recap],
    );
    await pool.query(
      "INSERT INTO call_jobs(id,call,prompt,label,state,generation,revision,handoff) VALUES($1,$2,'Recap','Recap','working',1,1,'recap')",
      [recap, other],
    );
    assert.equal((await request(foreign, "main", other)).status, 409);
    const before = await refreshSide(empty, read);
    await advanceCalls({});
    const patch = await read(after);
    assert.deepEqual(
      patch.items.map((row) => row.id),
      [after],
    );
    assert.equal(patch.card.id, anchor);
    const updated = await refreshSide(before, read);
    assert.equal(updated.items[0].reply, "Late recap");
    assert.equal(updated.items[1], before.items[1]);
    assert.equal(updated.items.at(-1).status, "running");
    assert.deepEqual(updated.items, (await read()).items);
    const wrongCard = await refreshSide(before, (cursor) =>
      cursor ? { ...patch, card: { ...patch.card, id: foreign } } : read(),
    );
    assert.deepEqual(wrongCard, updated);

    // One window misses the final update while another submits two more turns.
    await append(after, " final");
    await assert.rejects(
      refreshSide(first, async (cursor) => {
        await read(cursor);
        throw Error("Dropped response");
      }),
      /Dropped/,
    );
    assert.equal(sidePollDelay(first, true), 2000);
    await pool.query("UPDATE runs SET status='done' WHERE id=$1", [after]);
    const ids = [randomUUID(), randomUUID()].sort();
    await pool.query(
      `INSERT INTO runs(id,conversation,prompt,status,side_id,created)
      VALUES ($1,'main','Next','queued',$3,now()), ($2,'main','Earlier','done',$3,now())`,
      [ids[1], ids[0], thread],
    );
    const next = await refreshSide(first, read);
    assert.equal(next.items.at(-3).status, "done");
    assert.ok(next.items.at(-3).reply.endsWith(" final"));
    assert.deepEqual(
      next.items.slice(-2).map((t) => t.id),
      ids,
    );
    assert.deepEqual(next.items, (await read()).items);
    assert.equal(next.after, ids[1]);
    assert.equal(sidePollDelay(next, true), 2000);
    const legacy = await refreshSide(first, async () => ({
      items: (await read()).items,
    }));
    assert.deepEqual(legacy.items, next.items);
    assert.equal(legacy.after, undefined);
    const mismatch = await refreshSide(first, (cursor) =>
      cursor ? read(next.after) : read(),
    );
    assert.deepEqual(mismatch, next);
    await pool.query(
      "UPDATE runs SET status='error',selection='Retry' WHERE id=$1",
      [next.after],
    );
    await pool.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'error','First'),($1,'error','Last')",
      [next.after],
    );
    const failed = await refreshSide(next, read);
    assert.equal(failed.items.at(-1).why, "Last");
    assert.equal(failed.items.at(-1).selection, "Retry");
    assert.equal(sidePollDelay(failed, false), undefined);
    assert.equal(sidePollDelay(failed, true), undefined);
    assert.deepEqual(failed.items, (await read()).items);
    await pool.query("DELETE FROM side_threads WHERE id=$1", [thread]);
    assert.deepEqual((await refreshSide(next, read)).items, []);
    if (process.argv.includes("--browser")) {
      const { recovery } = await import("./side-chat-recovery.mjs");
      await recovery(pool, thread, request);
    }
    console.log("Side chat refresh passed");
  } finally {
    await stop();
  }
} finally {
  await db.stop();
  rmSync(dir, { recursive: true, force: true });
}
