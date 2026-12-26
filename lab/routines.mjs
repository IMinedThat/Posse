import { PgBoss } from "pg-boss";
import { Pool } from "pg";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
export async function testRoutines({
  browser,
  page,
  click,
  request,
  path,
  origin,
  stop,
  start,
}) {
  const config = {
    host: "127.0.0.1",
    port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
    user: "postgres",
    database: "postgres",
    password: readFileSync(path + "password", "utf8"),
  };
  const db = new Pool(config);
  db.on("error", () => {});
  const api = async (body, status = 200) => {
    const r = await request("/routines", body);
    assert.equal(r.status, status, body.op);
    return r.json();
  };
  const list = () => api({ op: "list" });
  const post = (route, token, body = {}) =>
    fetch(origin + route, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
  try {
    await click("Bot settings");
    await page.locator('[data-page="More settings"]').click();
    await page.getByText("Paired devices", { exact: true }).click();
    await click("Create pairing code");
    const code = await page.locator(".devices code").innerText();
    await click("Close");
    const other = await browser.newPage();
    other.setDefaultTimeout(10000);
    await other.goto(origin);
    await other.getByPlaceholder("Pairing code").fill(code);
    await other.getByRole("button", { name: "Pair", exact: true }).click();
    await other.getByPlaceholder("Message Chief of Staff").waitFor();
    const token = await other.evaluate(() => sessionStorage.paired);
    assert.equal((await post("/pair", code)).status, 401);
    for (const route of [
      "/companion?conversation=scout",
      "/routines",
      "/saved",
      "/events",
      "/integrations",
      "/automation",
      "/sandbox",
      "/computer",
    ])
      assert.equal((await post(route, token)).status, 401);
    const feed = await (await post("/companion", token)).json();
    assert.equal(
      (
        await post("/companion", token, {
          ...feed,
          id: randomUUID(),
          text: "/save no",
        })
      ).status,
      400,
    );
    await other.getByPlaceholder("Message Chief of Staff").fill("Say hello.");
    await other.getByRole("button", { name: "Send" }).click();
    await page
      .locator("article")
      .getByText("Say hello.", { exact: true })
      .waitFor();
    await page.locator("p.reply").first().waitFor();
    await page
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    await api({ op: "revoke", id: (await list()).devices[0].id });
    assert.equal((await post("/companion", token)).status, 401);
    await other.getByPlaceholder("Pairing code").waitFor();
    await other.close();
    const expired = await api({ op: "invite" });
    await db.query("UPDATE devices SET expires=now()");
    assert.equal((await post("/pair", expired.code)).status, 401);
    console.log(
      "Scoped device chat, expiry, reuse, sibling denial and revocation passed",
    );
    await page
      .getByPlaceholder("Message Chief of Staff")
      .fill("Every day at 8 am, Daily thought");
    await click("Send");
    await click("Confirm schedule");
    await page.locator(".schedule-line button.entry").first().click();
    await page.getByLabel("Name", { exact: true }).fill("Daily thought");
    await page
      .getByLabel("What should I do?")
      .fill("Reply in one word. Name a fruit.");
    await page.getByLabel("Repeat").selectOption("daily");
    await page.getByLabel("Next run").fill("2090-10-10T10:00");
    await click("Save");
    await page
      .getByRole("button", { name: /Daily thought/ })
      .first()
      .waitFor({ timeout: 4000 });
    const [r] = (await list()).routines;
    assert.ok(r.daily);
    const subscription = await api({ ...r, op: "calendarOn" });
    const url = origin + "/calendar/" + subscription.token + ".ics";
    const feedText = await (await fetch(url)).text();
    assert.match(feedText, /BEGIN:VCALENDAR/);
    assert.equal(feedText.split("BEGIN:VEVENT").length, 33);
    assert.ok(
      !feedText.includes(r.name) &&
        !feedText.includes(r.prompt) &&
        !feedText.includes(subscription.token),
    );
    assert.equal(
      (
        await request("/routines?conversation=scout", {
          ...r,
          revision: subscription.revision,
          op: "calendarOff",
        })
      ).status,
      409,
    );
    const rotated = await api({
      ...r,
      revision: subscription.revision,
      op: "calendarOn",
    });
    assert.equal((await fetch(url)).status, 404);
    const off = await api({
      ...r,
      revision: rotated.revision,
      op: "calendarOff",
    });
    assert.equal(
      (await fetch(origin + "/calendar/" + rotated.token + ".ics")).status,
      404,
    );
    await api({ ...r, revision: off.revision, op: "save", enabled: false });
    await api({ ...r, op: "save" }, 409);
    const daily = (await list()).routines[0];
    await api({ ...daily, op: "save", enabled: true });
    const once = {
      ...r,
      id: randomUUID(),
      revision: undefined,
      op: "save",
      daily: false,
      name: "One time",
      prompt: "What is two plus two?",
    };
    await api({ ...once, prompt: "/file blocked" }, 400);
    const gap = {
      ...once,
      id: randomUUID(),
      zone: "America/New_York",
      wall: "2030-03-10T02:30",
      daily: true,
      minutes: 30,
      until_day: "2030-03-10",
    };
    await api({ ...gap, minutes: 0 }, 400);
    await api({ ...gap, until_day: "2030-03-09" }, 400);
    const created = await api(gap);
    const test = { id: gap.id, op: "test", revision: created.revision };
    const preview = await api(test);
    assert.deepEqual(preview.times, [
      "2030-03-10T07:00:00.000Z",
      "2030-03-10T07:30:00.000Z",
      "2030-03-10T08:00:00.000Z",
    ]);
    assert.equal(
      (await db.query("SELECT FROM deliveries WHERE routine=$1", [gap.id]))
        .rowCount,
      0,
    );
    const publication = await api({ ...test, op: "calendarOn" });
    const ics = await (
      await fetch(origin + "/calendar/" + publication.token + ".ics")
    ).text();
    assert.equal(ics.match(/DTSTART:/g)?.length, 42);
    assert.equal(ics.match(/DTSTART:20300310T070000Z/g)?.length, 1);
    await api(test, 409);
    const skipped = await api({
      ...test,
      op: "skip",
      revision: publication.revision,
    });
    assert.equal(
      (await api({ ...test, revision: skipped.revision })).times[0],
      preview.times[1],
    );
    await api({ ...test, op: "delete", revision: skipped.revision });
    const repeated = {
      ...gap,
      id: randomUUID(),
      wall: "2030-11-03T01:30",
      until_day: "2030-11-03",
      enabled: false,
    };
    const paused = await api(repeated);
    const result = await api({
      op: "test",
      id: repeated.id,
      revision: paused.revision,
    });
    assert.equal(result.enabled, false);
    assert.equal(result.times[0], "2030-11-03T06:30:00.000Z");
    await api({ op: "delete", id: repeated.id, revision: paused.revision });
    console.log(
      "Wall intervals, bounded feed, DST gap, repeated hour and non-delivering checks passed",
    );
    const catchup = {
      ...gap,
      id: randomUUID(),
      zone: "UTC",
      wall: "2022-01-01T00:00",
      until_day: null,
      enabled: false,
    };
    const old = await api(catchup);
    const resumed = await api({
      id: catchup.id,
      revision: old.revision,
      op: "resume",
    });
    const future = (await list()).routines.find((r) => r.id === catchup.id);
    assert.ok(new Date(future.due) > new Date());
    assert.match(future.wall, /:(00|30)$/);
    await api({ id: catchup.id, revision: resumed.revision, op: "delete" });
    await api(once);
    await api(once, 409);
    await db.query(
      "UPDATE routines SET due=now()+CASE WHEN daily THEN interval '-4 days' ELSE interval '2 seconds' END",
    );
    await stop();
    // The one-time deadline passes with both controller and database offline.
    await delay(2400);
    const reconnected = page.waitForResponse(
      (r) => r.url().includes("/events?conversation=main") && r.ok(),
    );
    const t = performance.now();
    await start();
    const ready = performance.now();
    await reconnected;
    console.log("Warm controller ready", Math.round(ready - t), "ms");
    console.log(
      "Restart to browser SSE response",
      Math.round(performance.now() - t),
      "ms",
    );
    for (let i = 0; i < 120; i++) {
      if ((await list()).notices.length === 2) break;
      await delay(500);
    }
    const { notices, routines } = await list();
    assert.deepEqual(
      notices.map((n) => n.status),
      ["done", "done"],
    );
    assert.ok(routines.find((e) => e.daily).enabled);
    assert.equal(routines.find((e) => e.daily).late, true);
    assert.ok(!routines.find((e) => !e.daily).enabled);
    assert.ok(new Date(routines.find((e) => e.daily).due) > new Date());
    const queue = new PgBoss(config);
    await queue.start();
    try {
      const before = (await db.query("SELECT count(*) FROM events")).rows;
      const jobs = await Promise.all(
        [1, 2].map(() => queue.send("chat", { id: notices[0].run })),
      );
      assert.ok(jobs.every(Boolean));
      for (let i = 0; i < 30; i++) {
        const result = await db.query(
          "SELECT count(*)::int AS n FROM pgboss.job WHERE id=ANY($1::uuid[]) AND state='completed'",
          [jobs],
        );
        if (result.rows[0].n === 2) break;
        await delay(250);
        assert.ok(i < 29, "duplicate jobs consumed");
      }
      assert.deepEqual(
        (await db.query("SELECT count(*) FROM events")).rows,
        before,
      );
    } finally {
      await queue.stop();
    }
    console.log(
      "Two duplicate pg-boss deliveries consumed without new chat events",
    );
    await page
      .getByRole("button", { name: /Daily thought.*Reply ready/ })
      .click();
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      "turn-" + notices.find((n) => n.name === "Daily thought").run,
    );
    await click("Dismiss Daily thought");
    await stop();
    await start();
    await delay(2600);
    assert.equal((await list()).notices.length, 1);
    assert.equal((await db.query("SELECT * FROM deliveries")).rowCount, 2);
    for (const item of routines) await api({ ...item, op: "delete" });
    assert.equal((await list()).routines.length, 0);
    const proposal = {
      id: randomUUID(),
      zone: "UTC",
      wall: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
      time: "08:00",
      prompt: "Report",
      source: "Tomorrow, report",
      days: [],
      tomorrow: true,
    };
    await api({ op: "draft", proposal });
    await api(
      { op: "draft", proposal: { ...proposal, id: randomUUID() } },
      409,
    );
    await stop();
    await start();
    assert.deepEqual((await api({ op: "pending" })).draft, proposal);
    const save = {
      op: "save",
      confirm: true,
      name: "Report",
      prompt: "Report",
      zone: "UTC",
      wall: proposal.wall,
      id: proposal.id,
      daily: false,
      enabled: true,
    };
    await api({ ...save, prompt: "Modified" }, 409);
    await api(save);
    await api(save);
    assert.equal((await api({ op: "pending" })).draft, undefined);
    assert.equal((await list()).routines.length, 1);
    await api({ ...save, prompt: "Changed after confirmation" }, 409);
    assert.equal((await list()).recent, save.id);
    const field = page.getByPlaceholder("Message Chief of Staff");
    await field.fill(
      "Every 30 minutes from 2030-07-01 through 2030-07-02 in Asia/Tokyo, check notes",
    );
    await click("Send");
    await page
      .getByText(/Every 30 min.*Asia\/Tokyo/)
      .first()
      .waitFor();
    await click("Confirm schedule");
    await page
      .getByText("Confirm schedule", { exact: true })
      .waitFor({ state: "detached" });
    const updated = await list();
    const interval = updated.routines.find((r) => r.minutes === 30);
    assert.equal(updated.recent, interval.id);
    assert.equal(interval.zone, "Asia/Tokyo");
    assert.equal(interval.until_day, "2030-07-02");
    await field.fill("Test that routine");
    await click("Send");
    await click("Test routine");
    await page.getByText(/No messages sent/).waitFor();
    await click("Cancel");
    await api({ ...interval, op: "delete" });
    assert.equal((await list()).recent, undefined);
    const quiet = {
      ...save,
      id: randomUUID(),
      confirm: false,
      daily: true,
      changes_only: true,
      local_model: (await list()).models[0].id,
    };
    await api({ ...quiet, local_model: "unknown" }, 400);
    await api(quiet);
    await db.query(
      "UPDATE routines SET due=now()-interval '1 minute' WHERE id=$1",
      [quiet.id],
    );
    const expectStatus = async (field, expected, attempts, ms) => {
      let status;
      for (let i = 0; i < attempts; i++) {
        status = (await list()).routines.find((r) => r.id === quiet.id)?.[field];
        if (status === expected) return;
        await delay(ms);
      }
      assert.equal(status, expected, "Routine list: " + field);
    };
    await expectStatus("quiet", "unchanged", 60, 250);
    const checks = await db.query(
      "SELECT outcome FROM routine_checks WHERE routine=$1",
      [quiet.id],
    );
    assert.deepEqual(checks.rows, [{ outcome: "unchanged" }]);
    assert.equal(
      (await db.query("SELECT FROM deliveries WHERE routine=$1", [quiet.id]))
        .rowCount,
      0,
    );
    const receipts = await (
      await request("/preferences", { op: "receipts" })
    ).json();
    assert.ok(
      receipts.some((r) => r.target === quiet.id && r.operation === "INSERT"),
    );
    assert.ok(!JSON.stringify(receipts).includes(quiet.prompt));
    const example = randomUUID();
    await db.query(
      "INSERT INTO runs(id,prompt,status,conversation,engine) VALUES($1,'New chat message','done','main','codex')",
      [example],
    );
    await db.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'user','New chat message')",
      [example],
    );
    await db.query(
      "UPDATE routines SET due=now()-interval '1 minute' WHERE id=$1",
      [quiet.id],
    );
    await expectStatus("last_status", "done", 120, 500);
    const delivered = await db.query(
      "SELECT model,fixed_model,status FROM runs JOIN deliveries ON run=id WHERE routine=$1",
      [quiet.id],
    );
    assert.deepEqual(delivered.rows, [
      { model: quiet.local_model, fixed_model: true, status: "done" },
    ]);
    await db.query(
      "UPDATE routines SET due=now()-interval '1 minute' WHERE id=$1",
      [quiet.id],
    );
    await delay(2500);
    assert.equal(
      (await db.query("SELECT FROM deliveries WHERE routine=$1", [quiet.id]))
        .rowCount,
      1,
    );
    assert.equal(
      (
        await db.query("SELECT FROM routine_checks WHERE routine=$1", [
          quiet.id,
        ])
      ).rowCount,
      2,
    );
    const brief = {
      ...save,
      id: randomUUID(),
      confirm: false,
      name: "Morning",
      prompt: "Daily brief",
    };
    await api(brief);
    const fire = async (id) => {
      await db.query(
        "UPDATE routines SET due=now()-interval '1 minute' WHERE id=$1",
        [id],
      );
      await delay(3200);
    };
    await fire(brief.id);
    const summary = await db.query(
      "SELECT value FROM events JOIN deliveries USING(run) WHERE routine=$1 AND kind='text'",
      [brief.id],
    );
    assert.match(summary.rows[0].value, /Mail awaiting review/);
    const mail = {
      ...proposal,
      id: randomUUID(),
      prompt: "Summarize unread support mail",
      source: "Tomorrow at 8 summarize unread support mail",
    };
    assert.equal((await api({ op: "draft", proposal: mail })).draft.mail, null);
    const mailSave = {
      ...save,
      name: mail.prompt,
      prompt: mail.prompt,
      id: mail.id,
    };
    await api(mailSave, 409);
    await db.query(
      "INSERT INTO sources(conversation,kind,address,sender) VALUES('main','mail','in@example.test','sender@example.test')",
    );
    const reviewedMail = (
      await api({ op: "draft", previous: mail.id, proposal: mail })
    ).draft.mail;
    assert.equal(reviewedMail.address, "in@example.test");
    await api({ ...mailSave, mail: reviewedMail.binding });
    await db.query(
      "INSERT INTO inbox(conversation,kind,external_id,body,reply_to,recipient,source_revision) SELECT conversation,kind,'test','Parcel tomorrow',sender,address,revision FROM sources WHERE kind='mail' AND conversation='main'",
    );
    await fire(mail.id);
    const previews = await db.query(
      "SELECT value FROM events JOIN deliveries USING(run) WHERE routine=$1 AND kind='text'",
      [mail.id],
    );
    assert.match(previews.rows[0].value, /Parcel tomorrow/);
    await db.query("UPDATE routines SET enabled=true WHERE id=$1", [mail.id]);
    await fire(mail.id);
    assert.equal(
      (
        await db.query("SELECT outcome FROM routine_checks WHERE routine=$1", [
          mail.id,
        ])
      ).rows[0].outcome,
      "unchanged",
    );
    await db.query(
      "UPDATE sources SET revision=gen_random_uuid() WHERE conversation='main'",
    );
    await db.query("UPDATE routines SET enabled=true WHERE id=$1", [mail.id]);
    await fire(mail.id);
    assert.equal(
      (
        await db.query(
          "SELECT FROM routine_checks WHERE routine=$1 AND outcome='account changed'",
          [mail.id],
        )
      ).rowCount,
      1,
    );
    console.log(
      "Unconnected mail, reviewed inbox previews, suppression and rotation passed",
    );
    const prompt = "Ask Scout to name one color";
    const shared = {
      ...proposal,
      id: randomUUID(),
      prompt,
      source: "Tomorrow at 8, " + prompt,
    };
    const reviewed = (await api({ op: "draft", proposal: shared })).draft;
    assert.deepEqual(reviewed.team.names, ["AI Scout"]);
    const approval = { ...save, prompt, name: prompt, id: shared.id };
    await api(approval, 409);
    await api({ ...approval, team: reviewed.team.binding });
    await fire(shared.id);
    assert.equal(
      (
        await db.query(
          "SELECT FROM deliveries JOIN team_plans ON run=id WHERE routine=$1 AND source='main' AND 'scout'=ANY(members)",
          [shared.id],
        )
      ).rowCount,
      1,
    );
    const next = { ...shared, id: randomUUID() };
    const bound = (await api({ op: "draft", proposal: next })).draft;
    await api({ ...approval, id: next.id, team: bound.team.binding });
    await db.query(
      "UPDATE bots SET identity_revision=identity_revision+1 WHERE id='scout'",
    );
    await fire(next.id);
    assert.equal(
      (
        await db.query("SELECT outcome FROM routine_checks WHERE routine=$1", [
          next.id,
        ])
      ).rows[0].outcome,
      "team changed",
    );
    console.log(
      "Daily brief, reviewed team routing and stale recipient refusal passed",
    );
    console.log("Quiet checks, scoped receipts and fixed local model passed");
    console.log("Restart, stale proposal and duplicate confirmation passed");
    console.log(
      "Daily catch-up, single delivery, busy queue, durable notifications, stale edits and deletion passed",
    );
  } finally {
    await db.end();
  }
}
