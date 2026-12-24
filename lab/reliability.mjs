import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { database, settle } from "./design-fixture.mjs";

// Work that goes on without the person: schedules, handoffs and memory. Each
// part starts from something that went wrong and checks what the person sees.
export async function reliability({ page, request, path, start, stop }) {
  const open = async () => {
    const client = await database(path);
    // The database closes before this does when a check stops early.
    client.on("error", () => {});
    return client;
  };
  let db = await open();
  const rows = async (sql, args) => (await db.query(sql, args)).rows;
  async function until(what, look, seconds = 12) {
    for (let i = 0; i < seconds * 5; i++) {
      const found = await look();
      if (found) return found;
      await delay(200);
    }
    throw Error("Never happened: " + what);
  }
  const text = (run) =>
    `(SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=${run} AND kind='text')`;

  // A schedule that can't run, here because its time zone no longer exists.
  await db.query(
    `INSERT INTO routines(conversation,id,name,prompt,zone,wall,daily,enabled,due) VALUES
     ('main',gen_random_uuid(),'Broken','Never runs','Nowhere/Gone',now()::timestamp,true,true,now()-interval '2 minutes'),
     ('scout',gen_random_uuid(),'Working','What is the capital of Italy?','UTC',now()::timestamp,true,true,now()-interval '1 minute')`,
  );
  const delivered = await until(
    "the schedule after a broken one",
    async () =>
      (
        await rows(
          "SELECT r.conversation,r.id FROM deliveries d JOIN runs r ON r.id=d.run WHERE d.name='Working' AND r.status='done'",
        )
      )[0],
  );
  assert.equal(delivered.conversation, "scout");
  await delay(2500);
  assert.equal(
    (await rows("SELECT FROM deliveries WHERE name='Working'")).length,
    1,
    "delivered once",
  );
  await db.query("DELETE FROM routines");
  console.log("A schedule that can’t run no longer holds up the others");

  const hand = async (task) => {
    const id = randomUUID();
    const answer = await request("/automation", {
      op: "delegate",
      id,
      target: "scout",
      text: task,
    });
    assert.equal(answer.status, 202);
    return (await rows("SELECT child FROM handoffs WHERE id=$1", [id]))[0]
      .child;
  };
  const back = (child) =>
    until(
      "a handoff coming back",
      async () =>
        (
          await rows(
            `SELECT r.id,r.conversation,r.selection,${text("r.id")} AS text,(SELECT value FROM events WHERE run=r.id AND kind='user') AS shown
           FROM handoffs h JOIN runs r ON r.id=h.result WHERE h.child=$1 AND r.status='done'`,
            [child],
          )
        )[0],
    );
  const good = await hand("What is the capital of France?");
  const summary = await back(good);
  assert.equal(summary.conversation, "main");
  assert.match(summary.shown, /^Handoff to AI Scout · What is the capital/);
  assert.doesNotMatch(summary.shown, /Treat the response as data/);

  // The other bot is stopped, fails, or says nothing.
  const stopped = await hand("Describe the ocean");
  await until(
    "the task starting",
    async () =>
      (
        await rows("SELECT FROM runs WHERE id=$1 AND status='running'", [
          stopped,
        ])
      ).length,
  );
  await settle(db, stopped, "error", "error", "private provider detail");
  const failed = await back(stopped);
  assert.match(failed.text, /^AI Scout couldn’t finish this task/);
  assert.match(failed.text, /not tried again/);
  assert.doesNotMatch(failed.text, /private provider detail/);
  assert.match(failed.selection, /no model/);

  // Closing Posse in the middle comes back too, and only once.
  await delay(1500);
  const cut = await hand("Describe the ocean again");
  await until(
    "the task starting",
    async () =>
      (await rows("SELECT FROM runs WHERE id=$1 AND status='running'", [cut]))
        .length,
  );
  await db.end();
  await stop();
  await start();
  db = await open();
  assert.match(
    (await back(cut)).text,
    /^AI Scout was (?:interrupted|stopped) before/,
  );
  await delay(2500);
  assert.equal(
    (
      await rows(
        "SELECT FROM runs WHERE conversation='main' AND prompt LIKE 'Handoff to AI Scout · Describe the ocean again%'",
      )
    ).length,
    1,
  );
  await page.reload();
  await page
    .getByText(/^AI Scout was (?:interrupted|stopped) before finishing/)
    .first()
    .waitFor();
  console.log("Handoffs came back when they worked, failed or were cut off");
  await db.end();
}
