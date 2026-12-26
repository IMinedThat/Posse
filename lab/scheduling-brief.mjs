// node --import tsx lab/scheduling-brief.mjs · disposable Unix socket only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { makeBrief } from "../controller/routine-work.ts";

const { initdb, pg_ctl } = await import(
  "@embedded-postgres/" + process.platform + "-" + process.arch
);
const host = mkdtempSync("/tmp/brief-");
const db = join(host, "data");
const client = new pg.Client({ host, user: "postgres", database: "postgres" });
let started = false;
try {
  execFileSync(initdb, [
    "-D",
    db,
    "-U",
    "postgres",
    "-A",
    "trust",
    "--no-sync",
    "--locale=C",
    "-E",
    "UTF8",
  ]);
  execFileSync(pg_ctl, [
    "-D",
    db,
    "-l",
    join(host, "log"),
    "-o",
    `-h '' -k '${host}'`,
    "-w",
    "start",
  ]);
  started = true;
  await client.connect();
  // Keep now() fixed at both ends of the window.
  await client.query(`
    BEGIN;
    CREATE TEMP TABLE routines(conversation text, id text, enabled boolean, due timestamptz);
    CREATE TEMP TABLE inbox(conversation text, decision text, kind text);
    CREATE TEMP TABLE runs(id text, conversation text, prompt text, status text, restricted boolean, selection text, changed timestamptz, side_id text, round_id text);
    CREATE TEMP TABLE events(run text, kind text, value text);
    INSERT INTO routines VALUES
      ('bot', 'late', true, now() - interval '1 second'),
      ('bot', 'now', true, now()),
      ('bot', 'later', true, now() + interval '23 hours'),
      ('bot', 'outside', true, now() + interval '24 hours'),
      ('bot', 'paused', false, now()),
      ('bot', 'brief', true, now()),
      ('other', 'unrelated', true, now());
  `);
  await makeBrief(client, "bot", "run", "brief", "Daily brief");
  const { rows } = await client.query(
    "SELECT value FROM events WHERE kind='text'",
  );
  assert.match(rows[0].value, /^Upcoming routines in the next 24 hours · 2$/m);
} finally {
  await client.end();
  if (started)
    execFileSync(pg_ctl, ["-D", db, "-m", "immediate", "-w", "stop"]);
  rmSync(host, { recursive: true, force: true });
}
