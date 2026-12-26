// Run with node --import tsx lab/call-endings.mjs. Uses a disposable loopback database and stand-ins.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";

process.env.TEST_WORKSPACE = "1";
process.env.TEST_RUN = randomUUID();
process.env.PERSONAL_AI_DATA = resolve(".lab");
delete process.env.COMPOSE_TRIAL;
delete process.env.TEST_NO_LOCAL;
delete process.env.TEST_PLAN;
const { connection, root } = await import("../controller/workspace.ts");
assert.equal(root, resolve(".lab/test-" + process.env.TEST_RUN));
const socket = createServer();
await new Promise((ok) => socket.listen(0, "127.0.0.1", ok));
connection.port = socket.address().port;
await new Promise((ok) => socket.close(ok));
const database = new EmbeddedPostgres({
  ...connection,
  databaseDir: root + "/postgres",
  authMethod: "scram-sha-256",
  postgresFlags: ["-h", "127.0.0.1", "-k", ""],
  onLog: () => {},
  onError: console.error,
});
await database.initialise();
await database.start();
try {
  const { pool, stop } = await import("../controller/database.ts");
  try {
    const { calls, advanceCalls } = await import("../controller/calls.ts");
    async function run(
      words,
      { cut = false, failed = false, offline = false, interrupt = false } = {},
    ) {
      const call = randomUUID();
      const post = (op, fields = {}) =>
        calls("main", { op, call, ...fields }, {});
      assert.equal((await post("start")).status, 201);
      for (const text of words) {
        const answer = await post("say", { text });
        assert.equal(answer.status, 200);
        if (interrupt)
          assert.equal(
            (await post("cut", { line: answer.body.line, heard: "" })).status,
            200,
          );
      }
      if (failed)
        await pool.query("UPDATE call_jobs SET state='failed' WHERE call=$1", [
          call,
        ]);
      if (offline) process.env.TEST_NO_LOCAL = "1";
      assert.equal((await post("end", { cut })).status, 200);
      for (let i = 0; i < 100; i++) {
        const rows = (
          await pool.query(
            "SELECT kind,value FROM events WHERE run=(SELECT card FROM calls WHERE id=$1) ORDER BY seq",
            [call],
          )
        ).rows;
        if (!words.length) {
          assert.deepEqual(rows, []);
          return;
        }
        if (rows.at(-1)?.kind === "done") {
          delete process.env.TEST_NO_LOCAL;
          const card = JSON.parse(
            rows.findLast((e) => e.kind === "call").value,
          );
          assert.equal(card.cut, cut);
          return {
            card,
            note: rows
              .filter((e) => e.kind === "text")
              .map((e) => e.value)
              .join(""),
            steps: rows.filter((e) => e.kind === "reviewing").length,
          };
        }
        await delay(20);
      }
      assert.fail("Review did not finish");
    }
    await run([]);
    const quiet = await run(["What is the capital of France?", "Thanks, bye."]);
    assert.equal(quiet.note, "");
    assert.equal(quiet.steps, 0);
    assert.equal(quiet.card.followUp, false);
    // Checking the line is no request, even when nobody answered it in time.
    const line = await run(["Hello? Are you still there?"], {
      interrupt: true,
      cut: true,
    });
    assert.equal(line.note, "");
    assert.equal(line.card.followUp, false);
    // Before a call, it says who will get the words and stores nothing.
    const count = async () =>
      (await pool.query("SELECT count(*)::int n FROM calls")).rows[0].n;
    const before = await count();
    const route = await calls("main", { op: "route" }, {});
    assert.equal(route.status, 200);
    assert.equal(route.body.billed, false);
    assert.equal(await count(), before);
    assert.equal((await calls("nobody", { op: "route" }, {})).status, 404);
    const explicit = await run([
      "After the call, say hello in the chat.",
      "Thanks, bye.",
    ]);
    assert.equal(explicit.note, "Hello.");
    assert.equal(explicit.card.followUp, true);
    const interrupted = await run(["Where is Madrid?"], {
      interrupt: true,
      offline: true,
    });
    assert.equal(interrupted.card.followUp, true);
    assert.match(interrupted.note, /Where is Madrid.*couldn’t do that/s);
    const job = "Write a packing list.";
    const pending = await run([job]);
    assert.match(pending.note, /Still in progress.*packing list/);
    let attempts = 0;
    const reject = {
      enqueue: async () => {
        attempts++;
        return 400;
      },
    };
    await advanceCalls(reject);
    await advanceCalls(reject);
    assert.equal(attempts, 1);
    const failures = await pool.query(
      "SELECT value FROM events WHERE run=(SELECT card FROM calls WHERE id=$1) AND kind='text' AND value LIKE '%couldn’t start%'",
      [pending.card.id],
    );
    assert.equal(failures.rowCount, 1);
    assert.match(failures.rows[0].value, /packing list/);
    assert.match(
      (await run([job], { failed: true, cut: true })).note,
      /call cut off.*couldn’t finish.*packing list/s,
    );
    assert.match(
      (
        await run(["After the call, tell me what we talked about."], {
          offline: true,
        })
      ).note,
      /couldn’t put together a reliable recap/,
    );
    const full = await run([
      ...Array.from(
        { length: 5 },
        (_, i) => "Write a poem about number " + i + ".",
      ),
      "Write a shopping list.",
    ]);
    assert.match(full.note, /You also asked.*shopping list/);
    assert.equal(full.steps, 0);
    console.log(
      "Passed empty, casual, line check, explicit, pending, interrupted failure, offline recap and full queue calls",
    );
  } finally {
    await stop();
  }
} finally {
  await database.stop();
  rmSync(root, { recursive: true, force: true });
}
