// node --import tsx lab/connector-workflows.mjs
// Whole workflows in Gmail, Calendar, Drive, Sheets and GitHub, and everything
// that can go wrong with a connection, through the real code from a bot's tool to
// the request. The services are lab/app-world.mjs. The database is disposable and
// listens on a socket in this folder only. Nothing leaves this computer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { composio, says } from "./app-world.mjs";
import { keychain } from "./personal-vault-fixture.mjs";

const bin = resolve(
  `node_modules/@embedded-postgres/${process.platform}-${process.arch}/native/bin`,
);
const base = mkdtempSync(resolve(".connector-test-"));
const socket = process.cwd();
const number = randomInt(10000, 60000);
const pg = (name, ...args) =>
  execFileSync(bin + "/" + name, args, { stdio: "pipe" });
const service = await composio();
const { world, ran, next } = service;

// Every request goes to the stand-in. Any other place is a mistake.
dns.resolve4 = async (host) => {
  assert.equal(host, "backend.composio.dev");
  return ["93.184.216.34"];
};
https.request = (options, done) => {
  assert.equal(options.servername, "backend.composio.dev");
  return http.request(
    { ...options, hostname: "127.0.0.1", port: service.port, agent: false },
    done,
  );
};
syncBuiltinESMExports();
// Half a minute without an answer passes quickly here.
const { timeout } = AbortSignal;
AbortSignal.timeout = (ms) =>
  timeout.call(AbortSignal, ms === 30000 ? 700 : ms);
let skipped = 0;
const { now } = Date;
Date.now = () => now() + skipped;

let started = false,
  db;
try {
  Object.assign(process.env, {
    TEST_WORKSPACE: "1",
    TEST_RUN: randomUUID(),
    PERSONAL_AI_DATA: base,
    TEST_KEYCHAIN: base + "/security",
  });
  writeFileSync(base + "/security", keychain, { mode: 0o700 });
  const data = base + "/db";
  pg(
    "initdb",
    "-D",
    data,
    "-U",
    "postgres",
    "-A",
    "trust",
    "--locale=C",
    "-E",
    "UTF8",
  );
  pg(
    "pg_ctl",
    "-D",
    data,
    "-l",
    base + "/log",
    "-o",
    `-h '' -p ${number} -k '${socket}' -c unix_socket_permissions=0700 -c fsync=off`,
    "-w",
    "start",
  );
  started = true;
  const { connection, root } = await import("../controller/workspace.ts");
  Object.assign(connection, { host: socket, port: number });
  db = await import("../controller/database.ts");
  const { pool } = db;
  const { integrations } = await import("../controller/integrations.ts");
  const { appTools } = await import("../controller/connected-apps.ts");
  const { recorder } = await import("../controller/recorder.ts");
  const { stepped } = await import("../controller/steps.ts");
  const { apps: catalog } = await import("../controller/app-catalog.ts");

  const heard = [];
  const apps = async (op, more = {}, status = 200) => {
    const r = await integrations("main", { action: "apps", op, ...more }, "");
    heard.push(JSON.stringify(r.body));
    assert.equal(r.status, status, op + ": " + JSON.stringify(r.body));
    return r.body;
  };
  const account = async (label) =>
    (await apps("state")).accounts.find((a) => a.label === label);
  const level = async (label, to) => {
    const { id } = await account(label);
    const { grants } = await apps("state");
    const {
      rows: [{ generation }],
    } = await pool.query(
      "SELECT generation FROM conversations WHERE id='main'",
    );
    await apps("access", {
      id,
      level: to,
      generation,
      revision: grants.find((g) => g.account === id)?.revision,
    });
  };
  const newest = () => [...service.accounts.values()].at(-1);
  const until = async (check, what) => {
    for (let i = 0; i < 200; i++) {
      const found = await check();
      if (found) return found;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    assert.fail(what);
  };

  // One reply of a bot. Its steps are written down as in the app, and a
  // question waits for `answer`.
  async function reply(message, more = {}) {
    const run = randomUUID();
    await pool.query("UPDATE runs SET status='done' WHERE status='running'");
    await pool.query(
      "INSERT INTO runs(id,prompt,status) VALUES($1,$2,'running')",
      [run, message],
    );
    const save = async (news) => {
      await pool.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'step',$2)",
        [run, JSON.stringify(news)],
      );
      return true;
    };
    const steps = async () =>
      (
        await pool.query(
          "SELECT value FROM events WHERE run=$1 AND kind='step' ORDER BY seq",
          [run],
        )
      ).rows.reduce((all, { value }) => stepped(all, value), []);
    const turn = { message, earlier: "", outside: false, ...more };
    const kept = recorder(save);
    const tools = (await appTools("main", run, turn)).map(kept.keeping);
    const start = (name, args = {}, signal = new AbortController().signal) => {
      const tool = tools.find((t) => t.name.startsWith(name));
      assert.ok(tool, name + " isn’t offered");
      const all = tool.run(args, signal);
      all.then(
        (o) => heard.push(o),
        (e) => heard.push(e.message),
      );
      return all;
    };
    // The question that is open now.
    const question = () =>
      until(
        async () => (await steps()).findLast((s) => s.state === "asks"),
        "nobody was asked",
      );
    return {
      run,
      tools,
      steps,
      question,
      use: async (name, args) => {
        const output = await start(name, args);
        return JSON.parse(output.split("\n[Posse:")[0]);
      },
      raw: start,
      // A change with the person's answer to its question.
      change: async (name, args, allow = true) => {
        const before = ran.length;
        const all = start(name, args);
        all.catch(() => {});
        const step = await question();
        assert.equal(ran.length, before, "it went out before the answer");
        await apps("decide", { id: step.ask, allow });
        return all.then((o) => JSON.parse(o));
      },
      last: async () => (await steps()).at(-1),
    };
  }
  const refused = async (work, pattern) => {
    let error;
    await work.then(
      () => assert.fail("it worked"),
      (e) => (error = e),
    );
    assert.match(error.message, pattern);
    return error.message;
  };

  // Connecting. No bot gets anything before the person says so.
  await apps("key", { key: "ak_fixture_project_one" });
  const names = {
    gmail: "Mail",
    googlecalendar: "Calendar",
    googledrive: "Drive",
    googlesheets: "Sheets",
    github: "Code",
  };
  for (const [app, label] of Object.entries(names)) {
    const { link, accounts } = await apps("link", { app, label });
    assert.equal(link.opened, false, "a test never opens a browser");
    assert.ok(!accounts.find((a) => a.label === label).active);
    newest().status = "ACTIVE";
    await apps("check", { id: link.id });
    assert.ok((await account(label)).active);
  }
  assert.deepEqual(
    (await reply("Hello")).tools.map((t) => t.name),
    ["SHOW_EMAIL_DRAFT"],
  );
  for (const label of Object.values(names)) await level(label, "read");
  // The stand-in knows every action Posse offers in these apps.
  for (const { id, actions } of catalog.filter((a) => names[a.id]))
    for (const { slug } of actions)
      assert.ok(service.does.includes(slug), id + " " + slug);

  // Read only: everything can be read, nothing changed, and the bot is told what
  // there isn't.
  const reader = await reply("Look around");
  assert.ok(!reader.tools.some((t) => t.write));
  const told = reader.tools.map((t) => t.description).join("\n");
  assert.equal(told.match(/read access only/g).length, 5);
  assert.match(told, /can’t delete events, invite or notify guests/);
  assert.match(told, /can’t read what is in a file/);
  for (const label of Object.values(names)) await level(label, "ask");
  const { events, files, sheets, issues, sent } = world;
  const day = (h) => `2027-03-01T${h}:00:00Z`;
  const show = (reply, name, args) => reply.raw(name, args);
  // Presses Send on the card of an email.
  const press = async (r, status = 200) => {
    const step = (await r.steps()).findLast((s) => s.ask);
    const [{ seq }] = (
      await pool.query(
        "SELECT seq FROM events WHERE run=$1 AND kind='step' ORDER BY seq DESC LIMIT 1",
        [r.run],
      )
    ).rows;
    return apps(
      "decide",
      { id: step.ask, allow: true, revision: Number(seq) },
      status,
    );
  };
  const card = (r, state) =>
    until(async () => {
      const step = (await r.steps()).findLast((s) => s.ask);
      return step.state === state && step;
    }, "the card isn’t " + state);

  // Gmail: find an email, read it and its thread, answer it, write a new one.
  let r = await reply("Find Ana’s mail about the budget and answer her");
  let found = await r.use("GMAIL_FETCH_EMAILS", { query: "budget" });
  const { messageId, threadId } = found.messages[0];
  const read = await r.use("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", {
    message_id: messageId,
  });
  assert.match(read.body, /4200/);
  assert.match(
    await show(r, "GMAIL_SHOW_REPLY_DRAFT", {
      thread_id: threadId,
      recipient_email: read.from,
      message_body: "Yes, 4200 is fine.",
    }),
    /has not been sent/,
  );
  assert.equal(sent.length, 0, "a bot never sends");
  await press(r);
  await card(r, "done");
  assert.deepEqual(sent[0].to, ["ana@example.test"]);
  assert.equal(sent[0].thread, "t1");
  // A second press changes nothing.
  await press(r, 409);
  assert.equal(sent.length, 1);
  const thread = await r.use("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", {
    thread_id: threadId,
  });
  assert.equal(thread.messages.length, 2);
  r = await reply(
    "Email Ana that we meet at ten, and save it in my Drafts folder too",
  );
  const { results } = await r.use("GMAIL_SEARCH_PEOPLE", { query: "Ana" });
  const letter = { subject: "Tomorrow", body: "We meet at ten." };
  await r.change("GMAIL_CREATE_EMAIL_DRAFT", {
    recipient_email: results[0].email,
    ...letter,
  });
  assert.equal(world.kept.length, 1);
  await show(r, "SHOW_EMAIL_DRAFT", { to: results[0].email, ...letter });
  await press(r);
  await card(r, "done");
  assert.equal(sent.length, 2);
  console.log("Gmail: searched, read, answered, drafted and sent once each");

  // Calendar: find free time, add an event, find it again and move it.
  r = await reply("Add lunch with Ana to my calendar and move it to one");
  const range = { time_min: day("09"), time_max: day("17") };
  const { calendars } = await r.use("GOOGLECALENDAR_FIND_FREE_SLOTS", range);
  assert.equal(calendars.primary.free[0].start, "2027-03-01T09:30:00Z");
  const lunch = {
    summary: "Lunch",
    start_datetime: day("12"),
    end_datetime: day("13"),
  };
  await refused(
    r.change("GOOGLECALENDAR_CREATE_EVENT", lunch, false),
    /Not approved/,
  );
  assert.equal(events.length, 1);
  r = await reply("Add lunch with Ana to my calendar and move it to one");
  await r.change("GOOGLECALENDAR_CREATE_EVENT", lunch);
  found = await r.use("GOOGLECALENDAR_FIND_EVENT", range);
  const event = found.event_data.event_data.find((e) => e.summary === "Lunch");
  await r.change("GOOGLECALENDAR_PATCH_EVENT", {
    event_id: event.id,
    start_time: day("13"),
    end_time: day("14"),
  });
  assert.deepEqual(events.at(-1), {
    id: event.id,
    summary: "Lunch",
    start: day("13"),
    end: day("14"),
  });
  console.log("Calendar: found free time, added one event and moved it");

  // Drive: find a file, make a folder and a text file, and find that too.
  r = await reply("Create a folder and save my notes in Drive");
  found = await r.use("GOOGLEDRIVE_FIND_FILE", { q: "offsite" });
  assert.deepEqual(
    found.files.map((f) => f.id),
    ["f1"],
  );
  await r.change("GOOGLEDRIVE_CREATE_FOLDER", { name: "Offsite 2027" });
  await r.change("GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", {
    file_name: "Offsite notes",
    text_content: "Bring snacks.",
  });
  found = await r.use("GOOGLEDRIVE_FIND_FILE", { q: "offsite" });
  assert.equal(found.files.length, 3);
  assert.equal(files.at(-1).text, "Bring snacks.");
  console.log("Drive: found a file, made a folder and saved a text");

  // Sheets: find one, read it, add a row, make another and fill it.
  r = await reply(
    "Add catering to the budget sheet and create a summary sheet",
  );
  found = await r.use("GOOGLESHEETS_SEARCH_SPREADSHEETS", { query: "Budget" });
  const book = found.spreadsheets[0].id;
  const tabs = await r.use("GOOGLESHEETS_GET_SHEET_NAMES", {
    spreadsheet_id: book,
  });
  assert.deepEqual(tabs.sheet_names, ["Costs"]);
  const cells = { spreadsheet_id: book, range: "Costs!A1:B3" };
  await r.change("GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND", {
    spreadsheetId: book,
    range: "Costs!A1:B1",
    rows: "Catering\t1200",
  });
  found = await r.use("GOOGLESHEETS_VALUES_GET", cells);
  assert.deepEqual(found.values.at(-1), ["Catering", "1200"]);
  const { spreadsheet_id } = await r.change(
    "GOOGLESHEETS_CREATE_GOOGLE_SHEET1",
    { title: "Summary" },
  );
  await r.change("GOOGLESHEETS_VALUES_UPDATE", {
    spreadsheet_id,
    range: "Sheet1!A1:B1",
    values: "Total\t=SUM(1)",
  });
  // A formula stays text, which is what a bot is told.
  assert.deepEqual(sheets[spreadsheet_id].Sheet1, [["Total", "=SUM(1)"]]);
  console.log("Sheets: read, added a row, created and filled a spreadsheet");

  // GitHub: find the repository and an issue, comment, open another.
  r = await reply("Comment on the login issue and open one about the footer");
  await r.use("GITHUB_SEARCH_REPOSITORIES", { q: "site" });
  found = await r.use("GITHUB_SEARCH_ISSUES_AND_PULL_REQUESTS", {
    q: "repo:acme/site login",
  });
  const at = { owner: "acme", repo: "site" };
  const bug = { ...at, issue_number: String(found.items[0].number) };
  assert.equal((await r.use("GITHUB_GET_AN_ISSUE", bug)).body, "It loops");
  await r.use("GITHUB_GET_A_PULL_REQUEST", { ...at, pull_number: "2" });
  await r.change("GITHUB_CREATE_AN_ISSUE_COMMENT", {
    ...bug,
    body: "Fixed in #2.",
  });
  await r.change("GITHUB_CREATE_AN_ISSUE", {
    ...at,
    title: "Footer is cut off",
    body: "On phones.",
  });
  assert.deepEqual(issues[0].notes, ["Fixed in #2."]);
  assert.equal(issues.length, 2);
  console.log("GitHub: searched, read, commented once and opened one issue");

  // Some uses of an action fail. `count` says how many reached the service.
  const count = (slug) => ran.filter((x) => x.slug === slug).length;
  for (const label of Object.values(names)) await level(label, "full");
  const book2 = {
    summary: "Dentist",
    start_datetime: day("15"),
    end_datetime: day("16"),
  };
  const add = "GOOGLECALENDAR_CREATE_EVENT";

  // The sign-in lacks a permission. Nothing was changed, and that is certain, so
  // the chat doesn't say “may have been”. The person can sign in again although
  // the connection works, and until then it goes on working.
  next.push(says.googleScope);
  r = await reply("Add the dentist to my calendar");
  let before = count(add);
  let text = await refused(
    r.raw(add, book2),
    /^Nothing was changed\. Google Calendar didn’t allow this.*missing a permission.*Sign in again/,
  );
  assert.ok(!text.includes("SCOPE"), "none of the service’s own words");
  assert.equal((await r.last()).state, "failed");
  await refused(r.raw(add, book2), /Already requested/);
  assert.equal(count(add), before + 1);
  let calendar = await account("Calendar");
  assert.ok(calendar.active);
  assert.deepEqual(calendar.denied, [add]);
  const { link } = await apps("renew", { id: calendar.id });
  const old = [...service.accounts.values()].find(
    (a) => a.toolkit.slug === "googlecalendar",
  );
  r = await reply("What is on my calendar?");
  await r.use("GOOGLECALENDAR_FIND_EVENT", range);
  assert.equal(ran.at(-1).account, old.id, "the old one still works");
  // They press Cancel on Google's page. Nothing gets lost.
  newest().status = "FAILED";
  await apps("check", { id: calendar.id });
  calendar = await account("Calendar");
  assert.ok(calendar.active && calendar.stopped);
  assert.ok(!calendar.denied, "“Check connection” tries it again");
  next.push(says.googleScope);
  r = await reply("Add the dentist to my calendar");
  await refused(r.raw(add, book2), /missing a permission/);
  await apps("renew", { id: calendar.id });
  newest().status = "ACTIVE";
  await apps("check", { id: calendar.id });
  calendar = await account("Calendar");
  assert.ok(calendar.active && !calendar.denied && !calendar.stopped);
  assert.equal(link.id, calendar.id);
  r = await reply("Add the dentist to my calendar");
  before = events.length;
  await r.raw(add, book2);
  assert.equal(ran.at(-1).account, newest().id);
  assert.equal(events.length, before + 1, "added once, with the access it had");
  console.log(
    "A missing permission was named and granted without losing access",
  );

  // The person may not change this one file. A new sign-in wouldn't help, so
  // nobody is sent to do that.
  next.push(says.googleForbidden);
  r = await reply("Update the budget sheet");
  await refused(
    r.raw("GOOGLESHEETS_VALUES_UPDATE", {
      spreadsheet_id: book,
      range: "Costs!A1:A1",
      values: "Thing",
    }),
    /^Nothing was changed\. Google Sheets didn’t allow this\. Check there/,
  );
  assert.ok(!(await account("Sheets")).denied);
  next.push(says.githubLimit, says.githubScope);
  r = await reply("Open two issues and look at the login issue");
  const open = "GITHUB_CREATE_AN_ISSUE";
  await refused(
    r.raw(open, { ...at, title: "One", body: "x" }),
    /^Nothing was changed\. GitHub is getting too many requests/,
  );
  await refused(
    r.raw(open, { ...at, title: "Two", body: "x" }),
    /^Nothing was changed\..*missing a permission/,
  );
  assert.deepEqual((await account("Code")).denied, [open]);
  // Something that isn't there is only looked for once, and the bot hears why.
  await refused(
    r.raw("GITHUB_GET_AN_ISSUE", { ...at, issue_number: "99" }),
    /^GitHub couldn’t find that\..*It said: “404 Client Error/,
  );
  // It works after all, so nobody is asked to sign in again.
  await r.raw(open, { ...at, title: "Three", body: "x" });
  assert.ok(!(await account("Code")).denied);
  console.log("A refusal said whether a new sign-in would help");

  // Nobody can say what became of these. Each went out exactly once.
  const comment = "GITHUB_CREATE_AN_ISSUE_COMMENT";
  const odd = {
    hang: "hang",
    dropped: "drop",
    junk: "junk",
    "timed out": says.timedOut,
    broken: says.broken,
    odd: says.odd,
    "a timeout of Composio": { status: 408 },
    "a conflict": { status: 409 },
    "a gateway": { status: 502 },
    "a bare no": { status: 400 },
  };
  for (const [what, answer] of Object.entries(odd)) {
    next.push(answer);
    r = await reply("Comment on the login issue");
    before = count(comment);
    await refused(
      r.raw(comment, { ...bug, body: "About " + what }),
      /^Could not confirm the change/,
    );
    assert.equal((await r.last()).state, "unsure", what);
    await refused(
      r.raw(comment, { ...bug, body: "About " + what }),
      /Already requested/,
    );
    assert.equal(count(comment), before + 1, what + " was repeated");
  }
  // Several requests behind one action: the first may have worked.
  next.push(says.googleForbidden);
  r = await reply("Save my notes");
  await refused(
    r.raw("GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", {
      file_name: "Notes",
      text_content: "x",
    }),
    /Could not confirm/,
  );
  // Composio's own no comes before anything reaches the app.
  for (const [status, words] of [
    [402, /^Nothing was changed\. Composio needs a different plan/],
    [413, /^Nothing was changed\. /],
  ]) {
    next.push({ status });
    r = await reply("Save my notes");
    await refused(
      r.raw("GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", {
        file_name: "Notes " + status,
        text_content: "x",
      }),
      words,
    );
    assert.equal((await r.last()).state, "failed");
  }
  console.log("Unclear answers stayed unclear, and nothing was sent twice");

  // It was made, but nobody heard. The same change in a later message waits for a
  // yes and says why, although the bot has full access.
  const note = { ...bug, body: "Deployed." };
  next.push("late");
  r = await reply("Comment that it is deployed");
  await refused(r.raw(comment, note), /Could not confirm/);
  const notes = issues[0].notes;
  const deployed = () => notes.filter((n) => n === "Deployed.").length;
  assert.equal(deployed(), 1);
  r = await reply("Comment that it is deployed");
  let again = r.raw(comment, note);
  again.catch(() => {});
  let question = await r.question();
  assert.match(question.why, /may already have been made.*Check GitHub first/);
  await apps("decide", { id: question.ask, allow: false });
  await refused(again, /Not approved/);
  assert.equal(deployed(), 1);
  // They looked, and want it once more. After that there is no doubt left.
  r = await reply("It isn’t there, comment that it is deployed");
  await r.change(comment, note);
  assert.equal(deployed(), 2);
  r = await reply("Comment that it is deployed once more");
  await r.raw(comment, note);
  assert.equal(deployed(), 3);
  // Something else was never in doubt.
  assert.ok(!(await r.steps()).some((s) => s.ask));
  console.log("Repeating an unconfirmed change took a yes");

  // The sign-in ends. Reading says so, nothing more is sent, and a new one brings
  // the access back.
  const drive = await account("Drive");
  const mine = [...service.accounts.values()].find(
    (a) => a.toolkit.slug === "googledrive",
  );
  mine.status = "EXPIRED";
  r = await reply("Create the folder Later in Drive");
  await refused(
    r.raw("GOOGLEDRIVE_CREATE_FOLDER", { name: "Later" }),
    /^Nothing was changed\. Google Drive · Drive needs a new sign-in/,
  );
  assert.equal((await r.last()).state, "failed");
  assert.ok((await account("Drive")).lapsed);
  before = ran.length;
  await refused(
    r.raw("GOOGLEDRIVE_FIND_FILE", { q: "x" }),
    /needs a new sign-in/,
  );
  assert.equal(ran.length, before);
  await apps("renew", { id: drive.id });
  // Not finished yet, so it isn't connected yet.
  await apps("check", { id: drive.id });
  assert.ok(!(await account("Drive")).active);
  newest().status = "ACTIVE";
  await apps("check", { id: drive.id });
  r = await reply("Create the folder Later in Drive");
  await r.raw("GOOGLEDRIVE_CREATE_FOLDER", { name: "Later" });
  assert.equal(files.filter((f) => f.name === "Later").length, 1);
  // Google ended it, and Composio doesn't know yet.
  next.push(says.googleRevoked);
  await refused(
    r.raw("GOOGLEDRIVE_FIND_FILE", { q: "y" }),
    /^Google Drive didn’t accept the sign-in\. Choose Sign in again/,
  );
  assert.deepEqual((await account("Drive")).denied, ["GOOGLEDRIVE_FIND_FILE"]);
  // Somebody removed it in Composio.
  service.accounts.delete(newest().id);
  await apps("check", { id: drive.id });
  assert.ok((await account("Drive")).lapsed);
  console.log("An ended sign-in was explained and renewed with its access");

  // An email the mailbox refuses waits on its card with a way to sign in. Then it
  // goes out once, when Send is pressed again.
  next.push(says.googleScope);
  r = await reply("Email ana@example.test that the room is booked");
  const mail = { to: "ana@example.test", subject: "Room", body: "Booked." };
  await show(r, "SHOW_EMAIL_DRAFT", mail);
  const total = sent.length;
  await press(r);
  let shown = await until(async () => {
    const step = (await r.steps()).findLast((s) => s.ask);
    return step.state === "draft" && step.result && step;
  }, "the email doesn’t wait");
  assert.match(shown.result, /^Nothing was sent\. Gmail.*missing a permission/);
  assert.equal(shown.needs, "signin");
  assert.equal(sent.length, total);
  const { link: page } = await apps("connect", { id: shown.ask });
  assert.ok(page.url.startsWith("https://connect.composio.dev/"));
  newest().status = "ACTIVE";
  assert.deepEqual(await apps("connect", { id: shown.ask }), {});
  shown = await until(async () => {
    const step = (await r.steps()).findLast((s) => s.ask);
    // The address of the mailbox comes last.
    return step.needs === null && /@/.test(step.asked[0][1]) && step;
  }, "the card still asks for a sign-in");
  assert.equal(shown.result, "");
  assert.equal(sent.length, total, "signing in sends nothing");
  await press(r);
  await card(r, "done");
  assert.equal(sent.length, total + 1);
  // One that may have gone out is never sent again from its card.
  next.push("late");
  r = await reply("Email ana@example.test that lunch is on me");
  await show(r, "SHOW_EMAIL_DRAFT", { ...mail, subject: "Lunch" });
  await press(r);
  await card(r, "unsure");
  assert.match((await press(r, 409)).error, /may already have been sent/);
  assert.equal(sent.length, total + 2);
  console.log(
    "A refused email waited, and an unclear one was never sent again",
  );

  // An answer that isn't all of it says so.
  next.push({
    result_type: "completed",
    data: { messages: [], nextPageToken: "more" },
  });
  r = await reply("Any mail from Leo?");
  assert.match(
    await r.raw("GMAIL_FETCH_EMAILS", { query: "leo" }),
    /There are more results/,
  );
  world.mail[0].body = "Long. ".repeat(9000);
  text = await r.raw("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: "m1" });
  assert.ok(text.length <= 16000);
  assert.match(text, /only its start is here/);
  next.push({ status: 429, headers: { "retry-after": "90" } });
  await refused(
    r.raw("GMAIL_FETCH_EMAILS", { query: "x" }),
    /limit\. Try again in about 2 minutes/,
  );
  next.push("hang");
  await refused(r.raw("GMAIL_FETCH_EMAILS", { query: "y" }), /took too long/);
  // Stopped by a rule in their own project, before it ran.
  next.push({ result_type: "input_required", data: {} });
  r = await reply("Comment on the login issue");
  await refused(
    r.raw(comment, { ...bug, body: "Rule" }),
    /^Nothing was changed\. A setting in your Composio project/,
  );
  console.log("Partial, late and limited answers were named as such");

  // Composio itself no longer takes the key. The accounts and what bots may do
  // stay, and only a key for the same project brings them back.
  const same = async () => {
    const { accounts, grants } = await apps("state");
    return [accounts.map((a) => a.id), grants.map((g) => [g.account, g.level])];
  };
  const kept = await same();
  await apps("key", { key: "ak_fixture_project_two" }, 409);
  service.keys.clear();
  r = await reply("Comment on the login issue");
  await refused(
    r.raw(comment, { ...bug, body: "Later" }),
    /Composio no longer accepts this sign-in/,
  );
  assert.ok((await apps("state")).expired);
  service.keys.set("ak_fixture_project_two", "two");
  const { error } = await apps("key", { key: "ak_fixture_project_two" }, 409);
  assert.match(error, /different Composio account or project/);
  assert.ok((await apps("state")).expired);
  service.keys.set("ak_fixture_project_new", "one");
  assert.ok(!(await apps("key", { key: "ak_fixture_project_new" })).expired);
  assert.deepEqual(await same(), kept);
  r = await reply("Comment on the login issue");
  await r.raw(comment, { ...bug, body: "Later" });
  assert.equal(notes.at(-1), "Later");

  // The same with a personal sign-in.
  await apps("forget");
  assert.deepEqual(await same(), [[], []]);
  const signIn = async (status = 200) => {
    const { login } = await apps("signin");
    skipped += 6000;
    return apps("pollLogin", { attempt: login.attempt }, status);
  };
  assert.ok((await signIn()).personal);
  const first = await apps("link", { app: "github", label: "Code" });
  newest().status = "ACTIVE";
  await apps("check", { id: first.link.id });
  await level("Code", "read");
  const own = await same();
  await apps("signin", {}, 409);
  service.pass = "uak_fixture_personal_two";
  r = await reply("Look at the login issue");
  await refused(r.raw("GITHUB_GET_AN_ISSUE", bug), /no longer accepts/);
  service.org = "org_other";
  assert.match((await signIn(409)).error, /different Composio account/);
  service.org = "org_fixture";
  assert.ok(!(await signIn()).expired);
  assert.deepEqual(await same(), own);
  r = await reply("Look at the login issue");
  await r.use("GITHUB_GET_AN_ISSUE", bug);
  // A sign-in nobody finished says so, and isn't watched forever.
  const second = await apps("link", { app: "googledrive", label: "Drive" });
  newest().status = "EXPIRED";
  await apps("check", { id: second.link.id });
  const unfinished = await account("Drive");
  assert.ok(unfinished.stopped && !unfinished.active && !unfinished.lapsed);
  console.log("Composio was signed in to again with every account in place");

  // Nothing secret came back to a window or a bot, or is on disk as it is.
  const { rows } = await pool.query("SELECT value FROM events");
  const all = JSON.stringify([heard, rows]);
  assert.doesNotMatch(all, /provider-pass|ak_fixture|uak_fixture|"ca_\d/);
  assert.doesNotMatch(
    readFileSync(root + "/connected-apps.enc", "latin1"),
    /fixture|github/,
  );
  assert.equal(next.length, 0);
  if (service.problem) throw service.problem;
  console.log(
    "No key, pass or account ID leaked. All connector workflows passed",
  );
} catch (e) {
  console.error(e.message, e.stack?.split("\n").slice(0, 6).join("\n"));
  if (service.problem) console.error(service.problem);
  process.exitCode = 1;
} finally {
  await db?.stop();
  if (started)
    pg("pg_ctl", "-D", base + "/db", "-m", "immediate", "-w", "stop");
  service.close();
  rmSync(base, { recursive: true, force: true });
}
