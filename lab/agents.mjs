// Made-up conversations with bots that work together, from the first message to
// what comes back. Everything is on this computer: a throwaway workspace on free
// ports of its own, and a stand-in for the service behind a plan. No window opens.
//   node lab/agents.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { request as http } from "node:http";
import { tmpdir } from "node:os";
import pg from "pg";
import { fixture } from "./plans.mjs";

const free = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
};
const taken = [await free(), await free()];
const [web, data] = taken.map((s) => s.address().port);
await Promise.all(taken.map((s) => new Promise((ok) => s.close(ok))));
const folder = mkdtempSync(tmpdir() + "/posse-agents-");
const run = randomUUID();
const root = `${folder}/test-${run}/`;
const { plan, env, close } = await fixture();

let server, pool;
async function start() {
  const { NODE_OPTIONS: _, ...rest } = process.env;
  server = spawn(process.execPath, ["--import", "tsx", "controller/main.ts"], {
    env: {
      ...rest,
      ...env,
      NODE_OPTIONS:
        "--import=" + new URL("./own-ports.mjs", import.meta.url).href,
      TEST_OWN_PORTS: web + "," + data,
      TEST_WORKSPACE: "1",
      TEST_RUN: run,
      TEST_FIRST_RUN: "0",
      POSSE_RECOVER: "0",
      PERSONAL_AI_DATA: folder,
    },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error("Startup timeout")), 20000);
    server.stdout.on("data", (d) => {
      if (/Ready\./.test(d)) ok(clearTimeout(timer));
    });
    server.once("exit", () => fail(Error("Controller exited")));
  });
  pool = new pg.Pool({
    host: "127.0.0.1",
    port: data,
    user: "postgres",
    database: "postgres",
    password: readFileSync(root + "password", "utf8"),
  });
  pool.on("error", () => {});
}
async function stop() {
  await pool?.end();
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
const db = async (sql, values) => (await pool.query(sql, values)).rows;
// Posse only answers to its usual address, so that is what each request names.
const post = (route, body) =>
  new Promise((ok, fail) => {
    const req = http(
      {
        host: "127.0.0.1",
        port: web,
        path: route,
        method: "POST",
        headers: {
          host: "127.0.0.1:4318",
          authorization: "Bearer " + readFileSync(root + "owner", "utf8"),
        },
      },
      async (res) => {
        let raw = "";
        for await (const chunk of res) raw += chunk;
        ok({ status: res.statusCode, body: JSON.parse(raw || "{}") });
      },
    );
    req.once("error", fail);
    req.end(JSON.stringify(body));
  });
const until = async (what, look) => {
  for (let i = 0; i < 200; i++) {
    const found = await look();
    if (found) return found;
    await new Promise((ok) => setTimeout(ok, 75));
  }
  assert.fail("Never happened: " + what);
};

const content = (x) =>
  typeof x.content === "string" ? x.content : x.content.at(-1).text;
const said = (body) => content(body.input.findLast((x) => x.role === "user"));
const told = (body) =>
  body.input
    .filter((x) => x.type === "function_call_output")
    .map((x) => x.output);
const tools = (body) =>
  (body.tools ?? []).flatMap((t) => t.tools?.map((x) => x.name) ?? [t.type]);
const speaker = (body) => /^You are ([^.]+)\./.exec(body.instructions)?.[1];
const everything = (body) => JSON.stringify([body.instructions, body.input]);
const reply = (id) =>
  `coalesce((SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=${id} AND kind='text'),'')`;

// Who answers what. A chat's bot goes through its steps in order.
let script = {};
const play = (next) => {
  script = next;
  plan.asked.length = 0;
};
plan.answer = async (body) => {
  const { main = [], other = [], answer = "It doesn’t say.", back } = script;
  if (/has a question/.test(body.instructions)) return [{ text: answer }];
  if (/did work for you/.test(said(body)))
    return [{ text: back ?? "Here is what came back." }];
  const steps = speaker(body) === "Chief of Staff" ? main : other;
  const step = steps[told(body).length] ?? { text: "Fine." };
  const made = await (typeof step === "function" ? step(body) : step);
  return [].concat(made);
};
const pass = (task, bot = "AI Scout") => ({
  use: "pass_to_bot",
  args: { bot, task },
});
const asks = (question) => ({ use: "ask_for_details", args: { question } });

const send = async (text, chat = "main") => {
  const { body } = await post("/bots", { op: "list" });
  const b = body.bots.find((x) => x.id === chat);
  const id = randomUUID();
  const { status } = await post("/send?conversation=" + chat, {
    id,
    text,
    generation: b.generation,
    identityRevision: b.identity_revision,
  });
  assert.equal(status, 202, text);
  return id;
};
const over = (id) =>
  until(
    "the end of a reply",
    async () =>
      (
        await db(
          `SELECT status,${reply("$1::uuid")} AS text FROM runs WHERE id=$1::uuid AND status NOT IN ('queued','running','coordinating')`,
          [id],
        )
      )[0],
  );
// Sends a message and gives what the model got, first and last.
const say = async (text, next = {}) => {
  play(next);
  const id = await send(text);
  const { text: answer, status } = await over(id);
  const own = plan.asked.filter(
    (b) => speaker(b) === "Chief of Staff" && said(b).includes(text),
  );
  assert.ok(own.length, "nothing was asked for: " + text);
  return { id, answer, status, first: own[0], told: told(own.at(-1)) };
};
const passed = async () =>
  (await db("SELECT count(*)::int AS n FROM handoffs"))[0].n;
const back = (id) =>
  until(
    "what came back",
    async () =>
      (
        await db(
          `SELECT DISTINCT r.id,${reply("r.id")} AS text FROM handoffs h JOIN runs r ON r.id=h.result WHERE h.origin=$1 AND r.status='done'`,
          [id],
        )
      )[0],
  );
const settled = () =>
  until(
    "everything settled",
    async () =>
      !(
        await db(
          "SELECT 1 FROM runs WHERE status IN ('queued','running','coordinating') UNION ALL SELECT 1 FROM handoffs WHERE result IS NULL AND NOT dropped",
        )
      ).length,
  );
const clear = () =>
  db("DELETE FROM runs WHERE conversation IN ('main','scout')");
const latch = () => {
  let open;
  return { shut: new Promise((ok) => (open = ok)), open };
};

const chats = {
  async "a yes carries the request, and the answer knows the chat"() {
    await db(
      "INSERT INTO knowledge(id,owner,note,recipients) VALUES($1,'main','Is allergic to nickel','{}')",
      [randomUUID()],
    );
    await say("I need a quiet dishwasher under 60 cm, for at most 700 euros.", {
      main: [{ text: "Shall I ask AI Scout to compare some?" }],
    });
    const hold = latch();
    const task = "Research the quietest dishwashers under 60 cm";
    const yes = await say("Yes please", {
      main: [pass(task), { text: "AI Scout is on it." }],
      other: [
        asks("What is the budget?"),
        asks("what is the budget"),
        asks("Which color?"),
        () => hold.shut.then(() => ({ text: "The Fern 45, 640 euros." })),
      ],
      answer: "At most 700 euros.",
      back: "The Fern 45 is over your new limit.",
    });
    assert.equal(yes.answer, "AI Scout is on it.");
    const scout = await until("its questions", () =>
      plan.asked.find((b) => speaker(b) === "AI Scout" && told(b).length === 3),
    );
    // The bot that asked answers from the request behind the “yes”.
    const answering = plan.asked.filter((b) =>
      /has a question/.test(b.instructions),
    );
    assert.equal(answering.length, 2, "the same question costs nothing");
    assert.match(JSON.parse(said(answering[0])).request, /700 euros.*Yes/s);
    assert.match(told(scout)[1], /already asked that.*700 euros/s);
    // The other bot still sees only its task and the answers.
    assert.ok(!/dishwasher under 60 cm, for|nickel/.test(everything(scout)));
    // Meanwhile the person changes their mind.
    const script0 = script;
    const how = await (async () => {
      const id = await send("Make that 500 euros at most.");
      await over(id);
      return plan.asked.find(
        (b) => speaker(b) === "Chief of Staff" && /500 euros/.test(said(b)),
      );
    })();
    assert.equal(script, script0);
    assert.match(
      how.instructions,
      /AI Scout: "Research the quiet[^\n]*, working/,
    );
    hold.open();
    const came = await back(yes.id);
    assert.equal(came.text, "The Fern 45 is over your new limit.");
    const writing = plan.asked.find((b) => /did work for you/.test(said(b)));
    const all = JSON.parse(/\n(\{.*\})$/s.exec(said(writing))[1]);
    assert.equal(all.request, "Yes please");
    assert.match(all.before[0].person, /700 euros/);
    assert.match(all.before[0].you, /Shall I ask/);
    assert.deepEqual(all.since, ["Make that 500 euros at most."]);
    assert.match(writing.instructions, /Is allergic to nickel/);
    assert.deepEqual(tools(writing), [], "nothing to act with");
    await settled();
  },
  async "work that is on its way isn’t guessed at or given twice"() {
    const hold = latch();
    const one = await say("Find out which ferry to Ibiza is fastest", {
      main: [pass("Research the fastest ferry to Ibiza"), { text: "On it." }],
      other: [() => hold.shut.then(() => ({ text: "The Balearia." }))],
    });
    const held = script.other;
    const again = await say("Any news about the ferry?", {
      main: [
        pass("Research which ferry to Ibiza is the fastest"),
        { text: "Not back yet." },
      ],
      other: held,
    });
    assert.match(again.first.instructions, /Work you passed to other bots/);
    assert.match(again.first.instructions, /Don’t guess how far it is/);
    assert.match(
      again.told[0],
      /still on this for you.*Nothing was passed on/s,
    );
    assert.match(one.told[0], /has it now/);
    assert.match(one.told[0], /has it now/);
    // Another place is another task. A bot does one at a time, and says so.
    const text = "Find out which ferry to Palma is cheapest";
    const palma = pass("Research the cheapest ferry to Palma");
    const other = await say(text, {
      main: [palma, { text: "AI Scout is busy." }],
      other: held,
    });
    assert.match(other.told[0], /is busy with something else/);
    hold.open();
    await back(one.id);
    const later = await say(text, { main: [palma, { text: "On it." }] });
    assert.match(later.told[0], /has it now/);
    await back(later.id);
    await settled();
    assert.equal(
      (
        await db("SELECT FROM handoffs WHERE origin=ANY($1::uuid[])", [
          [one.id, again.id, other.id, later.id],
        ])
      ).length,
      2,
    );
    // Once it is back, the records are quiet again.
    const after = await say("Thanks!");
    assert.doesNotMatch(after.first.instructions, /Work you passed to other/);
    // What came back isn't something the person typed.
    assert.match(everything(after.first), /another bot sent back, not typed/);
  },
  async "private things stay, also in the next message"() {
    const n = await passed();
    await say("This is private: I have a rash on my arm.");
    const next = await say("What could cause that?");
    assert.ok(!tools(next.first).includes("pass_to_bot"));
    const task = await say("Which cream is good for the skin there", {
      main: [pass("Research creams for a rash")],
    });
    assert.match(task.told[0], /wants to keep private/);
    // Something else entirely isn't held back.
    const free = await say("Find out which kettle is quietest", {
      main: [pass("Research the quietest kettle"), { text: "On it." }],
    });
    assert.match(free.told[0], /has it now/);
    await back(free.id);
    assert.equal(await passed(), n + 1);
  },
  async "a bot named to keep it out doesn’t get it, and nobody else does"() {
    const n = await passed();
    const no = await say(
      "Find out which lamp is brightest, but don’t ask AI Scout",
    );
    assert.ok(!tools(no.first).includes("pass_to_bot"));
    assert.equal(await passed(), n);
  },
  async "a task says what it is about"() {
    const vague = await say("Which tent is the lightest one for two people?", {
      main: [
        pass("Research that"),
        pass("Research the lightest tent for two people"),
        { text: "On it." },
      ],
    });
    assert.match(vague.told[0], /doesn’t see this chat/);
    assert.match(vague.told[1], /has it now/);
    await back(vague.id);
  },
  async "a bot does what its own role is for"() {
    await db(
      "UPDATE bots SET role_label='Research and comparisons' FROM conversations c WHERE c.bot=bots.id AND c.id='main'",
    );
    const own = await say("Which rope holds the most", {
      main: [pass("Comparisons of ropes, a research task")],
    });
    assert.match(own.told[0], /fits your own role better/);
    await db(
      "UPDATE bots SET role_label='Planning' FROM conversations c WHERE c.bot=bots.id AND c.id='main'",
    );
  },
  async "a team step without an answer isn’t filled in"() {
    // Its words never arrive.
    await db(
      "CREATE FUNCTION lose() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'",
    );
    await db(
      "CREATE TRIGGER lose BEFORE INSERT ON events FOR EACH ROW WHEN (NEW.value='LOST') EXECUTE FUNCTION lose()",
    );
    play({
      other: [{ text: "LOST" }],
      main: [{ text: "AI Scout gave no answer." }],
    });
    const id = await send("Ask AI Scout to compare tents");
    assert.equal((await over(id)).text, "AI Scout gave no answer.");
    const summary = plan.asked.find((b) => speaker(b) === "Chief of Staff");
    assert.match(said(summary), /"ended":"finished without an answer/);
    await db("DROP FUNCTION lose CASCADE");
  },
  async "stopping ends it, and the bot knows"() {
    const hold = latch();
    const first = await say("Find out which train to Oslo is fastest", {
      main: [pass("Research the fastest train to Oslo"), { text: "On it." }],
      other: [() => hold.shut.then(() => ({ text: "Too late." }))],
    });
    const [{ child, id }] = await db(
      "SELECT id,child FROM handoffs WHERE origin=$1",
      [first.id],
    );
    await until(
      "the work",
      async () =>
        (
          await db("SELECT 1 FROM runs WHERE id=$1 AND status='running'", [
            child,
          ])
        ).length,
    );
    const { status } = await post("/automation?conversation=main", {
      op: "handoffStop",
      id,
    });
    assert.equal(status, 200);
    hold.open();
    const came = await back(first.id);
    assert.match(came.text, /was stopped before finishing/);
    await settled();
    assert.ok(
      !(await db("SELECT 1 FROM events WHERE value='Too late.'")).length,
    );
  },
  async "a restart keeps the records straight"() {
    const hold = latch();
    const first = await say("Find out which bus to Porto is cheapest", {
      main: [pass("Research the cheapest bus to Porto"), { text: "On it." }],
      other: [() => hold.shut.then(() => ({ text: "Too late." }))],
    });
    await until(
      "the work",
      async () =>
        (
          await db(
            "SELECT 1 FROM handoffs h JOIN runs r ON r.id=h.child WHERE h.origin=$1 AND r.status='running'",
            [first.id],
          )
        ).length,
    );
    await stop();
    hold.open();
    await start();
    assert.match((await back(first.id)).text, /interrupted before finishing/);
    await settled();
    const [{ n }] = await db(
      "SELECT count(DISTINCT result)::int AS n FROM handoffs WHERE origin=$1",
      [first.id],
    );
    assert.equal(n, 1);
  },
  async "what a bot remembers is what it says it remembers"() {
    const facts = () =>
      db(
        "SELECT note,archived FROM knowledge WHERE owner='main' ORDER BY created,note",
      );
    const keep = (note, replaces) => ({
      main: [{ use: "remember", args: { note, replaces } }, { text: "Noted." }],
    });
    await db("DELETE FROM knowledge");
    await db(
      "INSERT INTO knowledge(id,owner,note,recipients,archived) VALUES($1,'main','Lives in Lisbon','{}',true),($2,'main','Drinks tea.','{}',false)",
      [randomUUID(), randomUUID()],
    );
    // One that was put away comes back. It used to say the memory was full.
    let got = await say(
      "Remember that I live in Lisbon",
      keep("Lives in Lisbon"),
    );
    assert.match(got.told[0], /^Saved/);
    assert.ok((await facts()).every((f) => !f.archived));
    got = await say("Remember that I drink tea", keep("drinks tea"));
    assert.match(got.told[0], /already remember/);
    got = await say(
      "Remember that I moved to Porto",
      keep("Lives in Porto", "lives in Lisbon."),
    );
    assert.match(got.told[0], /^Saved/);
    assert.deepEqual(
      (await facts()).map((f) => f.note),
      ["Drinks tea.", "Lives in Porto"],
    );
    got = await say(
      "Remember that my car is red",
      keep("Their car is red", "Their car is blue"),
    );
    assert.match(got.told[0], /isn’t among what you remember/);
    // A full memory keeps what it had.
    await db(
      "INSERT INTO knowledge(id,owner,note,recipients) SELECT gen_random_uuid(),'main','Fact '||n,'{}' FROM generate_series(1,37) n",
    );
    got = await say("Remember that I like jazz", keep("Likes jazz"));
    assert.match(got.told[0], /memory is full/);
    assert.equal((await facts()).length, 40);
    got = await say(
      "Remember that I like jazz now, not Fact 1",
      keep("Likes jazz", "Fact 1"),
    );
    assert.match(got.told[0], /^Saved/);
    assert.equal((await facts()).length, 40);
    // An older fact this is about goes along, however many are newer.
    await db(
      "INSERT INTO knowledge(id,owner,note,recipients,created) SELECT gen_random_uuid(),'scout','Shared '||n,'{main}',now()+interval '1 minute' FROM generate_series(1,30) n",
    );
    await db(
      "UPDATE knowledge SET note='Is allergic to peanuts',created=now()-interval '1 year' WHERE owner='main' AND note='Fact 2'",
    );
    got = await say("What could I cook tonight?");
    assert.match(got.first.instructions, /Is allergic to peanuts/);
    await db("DELETE FROM knowledge");
  },
  async "one long answer doesn’t hide itself or what came before"() {
    await clear();
    await say("My sister is called Clara and she lives in Faro.");
    const long =
      "OPENING of the guide. " + "More about the garden. ".repeat(3000);
    await say("Write me a long garden guide", { main: [{ text: long }] });
    await say("Thanks!");
    const got = await say("Make it shorter", {
      main: [
        { use: "earlier_in_this_chat", args: { words: "the sisters" } },
        { text: "Done." },
      ],
    });
    assert.ok(everything(got.first).includes("OPENING of the guide."));
    assert.match(said(got.first), /goes further back than what you see/);
    assert.match(got.told[0], /Clara/);
    await clear();
    const small = await say("Hello");
    assert.doesNotMatch(everything(small.first), /goes further back/);
  },
};

let failed = 0;
const only = process.argv[2];
try {
  await start();
  await db("UPDATE bots SET auth='chatgpt',remote_model='gpt-6.2-sol'");
  for (const [id, label] of [
    ["main", "Planning"],
    ["scout", "Research"],
  ])
    await db(
      "UPDATE bots SET role_label=$2 FROM conversations c WHERE c.bot=bots.id AND c.id=$1",
      [id, label],
    );
  for (const [name, check] of Object.entries(chats)) {
    if (only && !name.includes(only)) continue;
    try {
      await clear();
      await check();
      console.log("ok  " + name);
    } catch (e) {
      failed++;
      console.log("NOT " + name + "\n" + e.stack);
      await settled().catch(() => {});
    }
  }
} finally {
  await stop();
  close();
  rmSync(folder, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
