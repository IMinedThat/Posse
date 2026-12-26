// Run inside a disposable, network-restricted Linux controller.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";
const root = ".lab/server/";
assert.equal(
  readFileSync("/proc/net/route", "utf8")
    .split("\n")
    .some((l) => l.split(/\s+/)[1] === "00000000"),
  false,
  "External route available",
);
const base = "http://127.0.0.1:4319";
for (let i = 0; i < 80; i++) {
  if (
    await fetch(base).then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  await wait(500);
}
const owner = readFileSync(root + "owner", "utf8");
async function call(route, body, token = owner, status = 200) {
  const response = await fetch(base + route, {
    method: body ? "POST" : "GET",
    headers: { authorization: "Bearer " + token },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status, route);
  return response.json();
}
const db = new pg.Client({
  host: "database",
  user: "postgres",
  password: readFileSync(root + "password", "utf8"),
});
await db.connect();
try {
  const list = () => call("/routines", { op: "list" });
  const history = () => call("/export");
  assert.equal(
    (await db.query("SELECT max(version) AS n FROM migrations")).rows[0].n,
    76,
  );
  assert.equal((await history()).bot, "Upgrade fixture");
  if (process.argv.includes("--restored")) {
    const [room] = await call("/rooms", { op: "list" });
    const [round] = await call("/rooms", { op: "read", room: room.id });
    assert.equal(round.answers.length, 2);
    assert.ok(round.answers.every((a) => a.status === "done" && a.reply));
    console.log("Group discussion and both replies restored");
    const totals = await call("/tasks", { op: "counts" });
    assert.equal(totals.working, 0);
    assert.deepEqual(totals.current, {});
    const pins = await call("/tasks", { op: "list", filter: "Pinned" });
    assert.equal(pins.items.length, 1);
    assert.equal(pins.items[0].room, room.id);
    assert.equal(pins.items[0].unread, false);
    console.log("Task pin, group destination and read state restored");
    const [plan] = (await call("/automation", { op: "list" })).teams;
    assert.equal(plan.state, "done");
    assert.ok(plan.steps.every((s) => s.status === "done"));
    assert.equal(plan.steps.at(-1).run, plan.id);
    const restoredTurn = (await history()).events.filter(
      (e) => e.run === plan.id,
    );
    assert.deepEqual(
      restoredTurn.filter((e) => e.kind === "user").map((e) => e.value),
      [plan.goal],
    );
    assert.ok(restoredTurn.some((e) => e.kind === "text" && e.value.trim()));
    assert.equal(restoredTurn.at(-1).kind, "done");
    console.log(
      "Original chat request, delegated tasks and final summary restored",
    );
    const roster = await call("/bots", { op: "list" });
    const custom = roster.bots.find((b) => b.name === "Restored writer");
    assert.ok(custom);
    const prefs = await call("/preferences?conversation=" + custom.id, {
      op: "list",
    });
    assert.equal(prefs.auth, "none");
    assert.equal(prefs.remote_model, null);
    assert.equal(prefs.keys["api-key"].stored, false);
    assert.equal(prefs.memory, "Offline memory");
    assert.equal(prefs.auto_team, false);
    assert.equal(prefs.facts[0].note, "Offline fact");
    assert.ok(
      (
        await call("/preferences?conversation=scout", { op: "list" })
      ).facts.some((f) => f.note === "Offline fact"),
    );
    console.log(
      "Knowledge sharing restored with automatic team routing disabled",
    );
    console.log("Custom identity and memory restored without remote access");
    const data = await list();
    assert.equal(data.devices.length, 0);
    assert.deepEqual((await call("/automation", { op: "list" })).sources, []);
    assert.equal(data.routines.length, 1);
    assert.equal(data.routines[0].enabled, false);
    assert.equal(data.notices[0].status, "done");
    assert.equal((await history()).events.at(-1).kind, "done");
    assert.equal(
      readFileSync(root + "library-main-0/probe.txt", "utf8"),
      "offline fixture",
    );
    assert.ok(
      (
        await db.query(
          "SELECT bool_and(handle IS NULL AND NOT files_enabled) AS ok FROM conversations",
        )
      ).rows[0].ok,
    );
    console.log("Restored history, Library and disabled grants verified");
  } else {
    await call("/automation", { op: "configure", kind: "webhook" });
    const { code } = await call("/routines", { op: "invite" });
    const { token } = await call("/pair", {}, code);
    await call("/pair", {}, code, 401);
    await call("/companion", {}, token);
    await call("/tasks", { op: "list" }, token, 401);
    await call("/companion?conversation=scout", {}, token, 401);
    const note = randomUUID();
    await call(
      "/send",
      { generation: 0, id: note, text: "/save offline note" },
      owner,
      202,
    );
    const counts = await call("/tasks", { op: "counts" });
    assert.equal(counts.current.main, "review");
    assert.equal(counts.review, 1);
    await call("/saved", { id: note });
    assert.equal((await history()).events.at(-1).kind, "saved");
    const entry = {
      op: "save",
      id: randomUUID(),
      zone: "UTC",
      wall: "2091-02-01T14:00",
      name: "Daily",
      prompt: "What is the capital of France? Give only the city name.",
      enabled: true,
      daily: true,
    };
    await call("/routines", entry);
    await call("/routines", entry, owner, 409);
    await db.query("UPDATE routines SET due=now()-interval '2 days'");
    for (let i = 0; i < 180; i++) {
      if ((await list()).notices.length) break;
      await wait(500);
    }
    const info = await list();
    assert.equal(info.notices.length, 1);
    assert.equal(
      info.notices[0].status,
      process.argv.includes("--no-engine") ? "error" : "done",
    );
    assert.equal(
      (await history()).events.filter(
        (e) => e.kind === "user" && e.value === entry.prompt,
      ).length,
      1,
    );
    assert.ok(new Date(info.routines[0].due) > new Date());
    const scheduled = await call("/tasks", { op: "list", source: "Routine" });
    assert.equal(scheduled.items.length, 1);
    assert.equal(scheduled.items[0].status, info.notices[0].status);
    if (!process.argv.includes("--no-engine")) {
      const route = "/routines?conversation=scout";
      await call(route, { ...entry, id: randomUUID(), daily: false });
      await db.query(
        "UPDATE routines SET due=now()-interval '2 days' WHERE conversation='scout'",
      );
      for (let i = 0; i < 180; i++) {
        if ((await call(route, { op: "list" })).notices.length) break;
        await wait(500);
      }
      assert.equal(
        (await call(route, { op: "list" })).notices[0].status,
        "done",
      );
      for (const conversation of ["main", "scout"]) {
        const { rows } = await db.query(
          "SELECT input_tokens,output_tokens,estimated_usd FROM runs WHERE conversation=$1 AND status='done' ORDER BY created DESC LIMIT 1",
          [conversation],
        );
        assert.ok(rows[0]?.input_tokens > 0 && rows[0]?.output_tokens > 0);
        assert.notEqual(rows[0].estimated_usd, null);
        assert.equal(Number(rows[0].estimated_usd), 0);
      }
      console.log("Offline local token counts verified for both bots");
      const roster = await call("/bots", { op: "list" });
      for (const engine of ["claude", "gemini", "opencode"]) {
        if (!roster.engines.some((e) => e.id === engine && e.installed))
          continue;
        const { id: bot } = await call(
          "/bots",
          {
            op: "create",
            name: "Offline " + engine,
            engine,
            avatar: 1,
            category: "Sessions",
          },
          owner,
          201,
        );
        const id = randomUUID();
        await call(
          "/send?conversation=" + bot,
          {
            id,
            generation: 0,
            text: "Capital of France? Reply with only the city name.",
          },
          owner,
          202,
        );
        let row;
        for (let i = 0; i < 180; i++) {
          row = (
            await db.query(
              "SELECT r.status,c.handle, EXISTS(SELECT 1 FROM events WHERE run=r.id AND kind='text' AND value <> '') AS replied FROM runs r JOIN conversations c ON r.conversation=c.id WHERE r.id=$1 AND c.id=$2",
              [id, bot],
            )
          ).rows[0];
          if (row && !["running", "queued"].includes(row.status)) break;
          await wait(500);
        }
        assert.equal(row?.status, "done", engine + " local turn");
        assert.ok(row.replied);
        assert.match(
          row.handle,
          engine === "opencode" ? /^ses_/ : /^[a-f0-9-]{36}$/,
        );
        console.log("Offline " + engine + " session completed");
      }
      const room = await call(
        "/rooms",
        {
          op: "create",
          name: "Travel ideas",
          members: [
            { id: "main", role: "Planner" },
            { id: "scout", role: "Guide" },
          ],
        },
        owner,
        201,
      );
      await call(
        "/rooms",
        {
          op: "ask",
          room: room.id,
          id: randomUUID(),
          after: null,
          text: "Name one city in Japan.",
        },
        owner,
        202,
      );
      for (let i = 0; i < 240; i++) {
        const [round] = await call("/rooms", { op: "read", room: room.id });
        if (round.answers.every((a) => a.status === "done")) break;
        assert.ok(!round.answers.some((a) => a.status === "error"));
        await wait(500);
      }
      const [group] = await call("/rooms", { op: "list" });
      assert.deepEqual(group.active, []);
      console.log("Offline group completed");
      const { items } = await call("/tasks", { op: "list", source: "Group" });
      assert.equal(items.length, 2);
      await call("/tasks", { op: "pin", id: items[0].id, pinned: true });
      await call("/tasks", {
        op: "seen",
        items: [{ id: items[0].id, status: "done" }],
      });

      const ownerProfile = await call("/preferences", { op: "list" });
      await call(
        "/send",
        {
          generation: 0,
          identityRevision: ownerProfile.identity_revision,
          id: randomUUID(),
          text: "Ask Scout to name a French city, then ask Scout to name another French city.",
        },
        owner,
        202,
      );
      for (let i = 0; i < 300; i++) {
        const [team] = (await call("/automation", { op: "list" })).teams;
        if (team.state === "done") break;
        assert.ok(!team.steps.some((s) => s.status === "error"));
        await wait(500);
      }
      assert.equal(
        (await call("/automation", { op: "list" })).teams[0].state,
        "done",
      );
      console.log("Offline team completed");
      const custom = await call(
        "/bots",
        {
          op: "create",
          name: "Restored writer",
          category: "Writing",
          engine: "codex",
          avatar: 2,
        },
        owner,
        201,
      );
      const routePrefs = "/preferences?conversation=" + custom.id;
      const { identity_revision } = await call(routePrefs, { op: "list" });
      await call(routePrefs, {
        op: "memory",
        revision: identity_revision,
        value: "Offline memory",
      });
      await call(routePrefs, {
        op: "remember",
        note: "Offline fact",
        recipients: ["scout"],
        revision: (await call(routePrefs, { op: "list" })).identity_revision,
      });
      await call(routePrefs, {
        op: "routing",
        enabled: true,
        revision: (await call(routePrefs, { op: "list" })).identity_revision,
      });
      await call(routePrefs, {
        op: "store",
        value: "sk-" + randomUUID(),
        passphrase: randomUUID(),
      });
      await call("/connection?conversation=" + custom.id, {
        generation: 0,
        connection: "api-key",
        remote: "offline-fixture",
      });
      assert.equal(
        (await call(routePrefs, { op: "list" })).keys["api-key"].stored,
        true,
      );
    }
    console.log(
      process.arch,
      "offline upgrade, pairing and single catch-up",
      info.notices[0].status,
    );
  }
} finally {
  await db.end();
}
