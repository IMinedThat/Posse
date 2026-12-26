import { beforeRosterUpgrade } from "../controller/snapshot.mjs";
import { randomUUID, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import {
  writeFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  renameSync,
} from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import assert from "node:assert/strict";
const runId = randomUUID();
const root = resolve(".lab/test-" + runId);
mkdirSync(root, { mode: 0o700 });
const settings = {
  host: "127.0.0.1",
  port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
  user: "postgres",
  database: "postgres",
  password: randomBytes(32).toString("hex"),
};
const directory = join(root, "postgres");
async function exercise(init, fn) {
  const postgres = new EmbeddedPostgres({
    ...settings,
    databaseDir: directory,
    authMethod: "scram-sha-256",
    postgresFlags: ["-h", "127.0.0.1", "-k", ""],
    onLog: () => {},
    onError: console.error,
  });
  if (init) await postgres.initialise();
  await postgres.start();
  const c = new pg.Client(settings);
  try {
    await c.connect();
    await fn(c);
  } finally {
    await c.end();
    await postgres.stop();
  }
}
const migration = (n) =>
  readFileSync(
    "controller/migrations/" + String(n).padStart(3, "0") + ".sql",
    "utf8",
  );
async function checkResources(c) {
  const result = await c.query(`
    SELECT
    EXISTS(SELECT FROM runs r JOIN notes n ON n.run=r.id WHERE r.conversation='main' AND r.pinned AND n.body='brief') AS notes,
    EXISTS(SELECT FROM knowledge WHERE owner='main' AND recipients=ARRAY['scout'] AND note='trial') AS facts,
    EXISTS(SELECT FROM integrations WHERE conversation='main' AND workspace_default AND NOT enabled) AS integration,
    EXISTS(SELECT FROM routines WHERE conversation='main' AND enabled AND zone='UTC' AND daily) AS routine,
    EXISTS(SELECT FROM devices WHERE conversation='scout' AND NOT paired) AS pairing,
    EXISTS(SELECT FROM inbox WHERE conversation='main' AND external_id='event' AND decision='pending') AS inbox,
    EXISTS(SELECT FROM rooms WHERE name='Team') AS room,
    EXISTS(SELECT FROM team_plans WHERE source='main' AND state='done') AS team,
    EXISTS(SELECT FROM handoffs WHERE source='main' AND target='scout') AS handoff`);
  for (const [name, ok] of Object.entries(result.rows[0]))
    assert.equal(ok, true, name);
}
// Start the real database bootstrap twice on each historical schema. No model,
// browser or controller server is needed. Only this fixture knows the password.
async function checkCards() {
  writeFileSync(join(root, "password"), settings.password);
  const reopen = () =>
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        'import {stop} from "./controller/database.ts"; await stop()',
      ],
      {
        env: {
          ...process.env,
          TEST_WORKSPACE: "1",
          TEST_RUN: runId,
          PERSONAL_AI_DATA: resolve(".lab"),
          COMPOSE_TRIAL: "0",
        },
        timeout: 20000,
      },
    );
  for (const version of [0, 55, 56, 57, 58]) {
    const account = randomUUID(),
      run = randomUUID();
    await exercise(true, async (c) => {
      if (!version) return;
      await c.query(
        "BEGIN; CREATE TABLE migrations(version integer PRIMARY KEY)",
      );
      for (let n = 1; n <= version; n++) {
        await c.query(migration(n));
        await c.query("INSERT INTO migrations VALUES($1)", [n]);
      }
      await c.query(
        "INSERT INTO runs(id,prompt,status,conversation) VALUES($1,'fixture','done','main')",
        [run],
      );
      await c.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'text','kept')",
        [run],
      );
      if (version >= 56) {
        for (const [step, action] of [
          "GMAIL_SEND_EMAIL",
          "OUTLOOK_SEND_EMAIL",
        ].entries()) {
          const args = {
            subject: "Résumé",
            body: "First\nSecond",
            [version === 56 && !step ? "recipient_email" : "to"]:
              "a@example.test",
          };
          await c.query(
            "INSERT INTO drafts(id,run,step,account,action,args) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5)",
            [
              run,
              step + 1,
              version >= 57 && !step ? null : account,
              version >= 57 ? "EMAIL" : action,
              args,
            ],
          );
        }
      }
      await c.query("COMMIT");
    });
    for (let pass = 0; pass < 2; pass++)
      await exercise(false, async (c) => {
        reopen();
        assert.deepEqual(
          (
            await c.query(
              "SELECT version FROM migrations WHERE version BETWEEN 56 AND 59 ORDER BY version",
            )
          ).rows.map((r) => r.version),
          [56, 57, 58, 59],
        );
        if (version)
          assert.equal(
            (
              await c.query(
                "SELECT value FROM events WHERE run=$1 ORDER BY seq LIMIT 1",
                [run],
              )
            ).rows[0].value,
            "kept",
          );
        const { rows } = await c.query(
          "SELECT run,step,account,action,args,state FROM drafts ORDER BY step",
        );
        assert.deepEqual(
          rows,
          version < 56
            ? []
            : [1, 2].map((step) => ({
                run,
                step,
                account: version >= 57 && step === 1 ? null : account,
                action: "EMAIL",
                state: "open",
                args: {
                  subject: "Résumé",
                  body: "First\nSecond",
                  to: "a@example.test",
                },
              })),
        );
        if (!version || pass) return;
        const other = new pg.Client(settings);
        await other.connect();
        try {
          await c.query("BEGIN");
          const insert =
            "INSERT INTO events(run,kind,value) VALUES($1,'text',$2) RETURNING seq";
          const gap = (await c.query(insert, [run, "undone"])).rows[0].seq;
          await other.query("SET statement_timeout='3s'");
          const next = other.query(insert, [run, "after"]);
          await c.query("ROLLBACK");
          assert.ok((await next).rows[0].seq > gap);
          assert.deepEqual(
            (
              await other.query(
                "SELECT value FROM events WHERE run=$1 ORDER BY seq",
                [run],
              )
            ).rows.map((r) => r.value),
            ["kept", "after"],
          );
        } finally {
          await other.end();
        }
      });
    rmSync(directory, { recursive: true, force: true });
    console.log("Upgraded and reopened", version || "fresh");
  }
}
try {
  await checkCards();
  await exercise(true, async (c) => {
    for (let n = 1; n < 22; n++) await c.query(migration(n));
    await c.query("UPDATE bots SET memory='fixture' WHERE id='chief'");
    await c.query(
      "INSERT INTO runs(id,conversation,prompt,status) VALUES(gen_random_uuid(),'main','private draft','done')",
    );
    await c.query(
      "INSERT INTO bots(id,name,engine) VALUES('fixture','Writer','codex')",
    );
    await c.query(
      "INSERT INTO conversations(id,bot) VALUES('fixture','fixture')",
    );
    await c.query(`
      UPDATE runs SET pinned=true;
      INSERT INTO notes(run,body) SELECT id,'brief' FROM runs;
      INSERT INTO knowledge(id,owner,note,recipients) VALUES(gen_random_uuid(),'main','trial',ARRAY['scout']);
      INSERT INTO integrations(id,conversation,generation,engine,provider,url,tool,pin,revision,enabled,workspace_default)
        VALUES(gen_random_uuid(),'main',0,'codex','clock','local','time','fixture',gen_random_uuid(),false,true);
      INSERT INTO routines(id,conversation,name,prompt,zone,wall,daily,enabled,due)
        VALUES(gen_random_uuid(),'main','daily','test','UTC','2090-06-01',true,true,'2090-06-01');
      INSERT INTO devices(conversation,digest) VALUES('scout','fixture');
      INSERT INTO sources(conversation,kind) VALUES('main','webhook');
      INSERT INTO inbox(conversation,kind,external_id,body) VALUES('main','webhook','event','test');
      INSERT INTO rooms(name,members) VALUES('Team','["main","scout"]');
      INSERT INTO team_plans(id,source,goal,members,steps,state)
        VALUES(gen_random_uuid(),'main','test',ARRAY['main','scout'],'[]','done');
      INSERT INTO handoffs(id,source,target) VALUES(gen_random_uuid(),'main','scout');`);
    await checkResources(c);
  });
  beforeRosterUpgrade(root);
  beforeRosterUpgrade(root);
  await exercise(false, async (c) => {
    await c.query("BEGIN");
    await c.query(migration(22));
    await c.query(migration(23));
    await c.query(migration(24));
    await c.query(migration(25));
    await c.query(migration(26));
    await c.query(migration(27));
    await c.query(migration(28));
    await c.query(migration(29));
    await c.query(migration(30));
    await c.query(migration(31));
    await c.query(migration(32));
    await c.query(migration(33));
    await c.query(migration(34));
    await c.query(migration(35));
    await c.query(migration(36));
    await c.query(migration(37));
    await c.query(migration(38));
    await c.query(migration(39));
    await c.query(migration(40));
    await c.query(migration(41));
    await c.query(migration(42));
    assert.equal(
      (
        await c.query(
          "SELECT to_char(routine_instant('2030-03-10 02:30','America/New_York') AT TIME ZONE 'America/New_York','HH24:MI') AS t",
        )
      ).rows[0].t,
      "03:00",
    );
    const next = async (day, skip = []) =>
      (
        await c.query(
          "SELECT to_char(next_routine_wall($1,'America/New_York',NULL,$2,'-infinity'),'YYYY-MM-DD HH24:MI') AS dt",
          [day, skip],
        )
      ).rows[0].dt;
    assert.equal(await next("2030-03-10 02:30"), "2030-03-10 02:30");
    assert.equal(
      await next("2030-03-10 08:00", ["2030-03-10"]),
      "2030-03-11 08:00",
    );
    assert.equal(
      (
        await c.query(
          "SELECT to_char(next_routine_wall('2030-11-03 01:30','America/New_York',NULL,'{}','-infinity') AT TIME ZONE 'America/New_York' AT TIME ZONE 'UTC','HH24:MI') AS t",
        )
      ).rows[0].t,
      "06:30",
    );
    await c.query("COMMIT");
    await checkResources(c);
    const { rows } = await c.query(
      "SELECT c.id,c.private_display,b.memory FROM conversations c JOIN bots b ON c.bot=b.id ORDER BY placement",
    );
    assert.deepEqual(
      rows.map((b) => b.id),
      ["main", "scout", "fixture"],
    );
    assert.equal(rows[0].memory, "fixture");
    assert.equal(rows[0].private_display, "main");
    const workspace = (
      await c.query("SELECT workspace_id FROM roster_settings")
    ).rows[0].workspace_id;
    await c.query(
      "INSERT INTO client_grants(conversation,generation,label,digest,scopes,expires) VALUES('main',0,'Test','synthetic',ARRAY['status'],now()+interval '1 hour')",
    );
    await c.query("UPDATE routines SET calendar_digest='synthetic'");
    await c.query(readFileSync("deploy/restore.sql", "utf8"));
    assert.notEqual(
      (await c.query("SELECT workspace_id FROM roster_settings")).rows[0]
        .workspace_id,
      workspace,
    );
    for (const table of [
      "client_grants",
      "devices",
      "sources",
      "routines WHERE enabled OR calendar_digest IS NOT NULL",
      "integrations WHERE enabled",
    ])
      assert.equal((await c.query("SELECT FROM " + table)).rowCount, 0);
    console.log(
      "Logical restore reset workspace identity, grants, devices, calendar and scheduled work",
    );
    await c.query(
      "UPDATE conversations SET lifecycle='deleted' WHERE id='main'",
    );
    await assert.rejects(
      c.query(
        "INSERT INTO runs(id,conversation,prompt,status) VALUES(gen_random_uuid(),'main','blocked','queued')",
      ),
      { code: "23514" },
    );
  });
  renameSync(directory, join(root, "candidate"));
  renameSync(join(root, "before-desktop-040", "postgres"), directory);
  await exercise(false, async (c) => {
    await checkResources(c);
    assert.equal(
      (await c.query("SELECT prompt FROM runs")).rows[0].prompt,
      "private draft",
    );
    assert.equal(
      (await c.query("SELECT to_regclass('public.roster_settings') AS t"))
        .rows[0].t,
      null,
    );
  });
  console.log(
    "Upgrade from 021, inactive execution guard and cold PostgreSQL rollback passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
