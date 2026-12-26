// What is asked for on a call, all the way to the bot's own chat: emails on their
// cards, any other task, and going over the call afterwards.
//   npm run build && node --import tsx lab/call-email.mjs [--shots]
// It runs the real controller with a disposable database, both on free loopback
// ports, so it can go beside an open Posse. The plan, Gmail and the words from
// the microphone are made up. Nothing is recorded, played or sent.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { chromium } from "playwright";
import {
  bench,
  fixture as standIns,
  offered,
  results,
} from "./managed-apps.mjs";

const shots = process.argv.includes("--shots") && ".lab/call-email/";
if (shots) mkdirSync(shots, { recursive: true });
const fixture = await standIns();
Object.assign(process.env, fixture.env, {
  TEST_WORKSPACE: "1",
  TEST_RUN: randomUUID(),
  PERSONAL_AI_DATA: resolve(".lab"),
});
for (const name of [
  "COMPOSE_TRIAL",
  "NATIVE_SMOKE",
  "TEST_NO_LOCAL",
  "TEST_FIRST_RUN",
])
  delete process.env[name];
await import("./fixture-route.mjs");
const { connection, owner, root } = await import("../controller/workspace.ts");
assert.equal(root, resolve(".lab/test-" + process.env.TEST_RUN));
const free = async () => {
  const socket = net.createServer();
  await new Promise((ok) => socket.listen(0, "127.0.0.1", ok));
  const { port } = socket.address();
  await new Promise((ok) => socket.close(ok));
  return port;
};
connection.port = await free();
// The controller thinks it is on its usual port. Nobody else notices.
const usual = 4318;
let port;
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (wanted, ...rest) {
  if (wanted !== usual) return listen.call(this, wanted, ...rest);
  this.once("listening", () => (port = this.address().port));
  return listen.call(this, 0, ...rest);
};
const database = new EmbeddedPostgres({
  ...connection,
  databaseDir: root + "/postgres",
  authMethod: "scram-sha-256",
  postgresFlags: ["-h", "127.0.0.1", "-k", ""],
  onLog: () => {},
  onError: console.error,
});
const until = async (check, what, times = 200) => {
  for (let i = 0; i < times; i++) {
    const found = await check();
    if (found) return found;
    await new Promise((ok) => setTimeout(ok, 75));
  }
  assert.fail(what);
};
const request = (route, body) =>
  new Promise((ok, fail) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: route,
        method: "POST",
        headers: {
          host: "127.0.0.1:" + usual,
          authorization: "Bearer " + owner,
        },
      },
      async (res) => {
        let text = "";
        for await (const part of res) text += part;
        ok({
          status: res.statusCode,
          text: async () => text,
          json: async () => JSON.parse(text),
        });
      },
    );
    req.once("error", fail);
    req.end(JSON.stringify({ generation: 0, ...body }));
  });

let browser, pool;
await database.initialise();
await database.start();
try {
  ({ pool } = await import("../controller/database.ts"));
  await import("../controller/worker.ts");
  await until(() => port, "the controller never started");
  const rows = async (sql, ...values) => (await pool.query(sql, values)).rows;
  const { provider, plan } = fixture;
  const { apps, connect, answers, level } = bench({
    request,
    fixture,
    path: root + "/",
    name: "call",
  });
  await answers();

  // The same model talks on the call and writes in the chat. Each is told apart
  // by what it was asked.
  const written = [];
  let compose = () => [{ text: "Here you go." }];
  const recaps = [];
  let recount = () => [{ text: "We talked about your emails." }];
  const goOver = (body) => {
    if (!results(body).length) recaps.push(JSON.stringify(body.input));
    return recount(body);
  };
  let chatter = () => [{ text: "Doing well, thanks." }];
  plan.answer = async (body) => {
    if (/on a voice call\. /.test(body.instructions ?? ""))
      return chatter(body);
    if (/You name phone calls/.test(body.instructions ?? ""))
      return [{ text: "Email to Sarah" }];
    if (!offered(body).length) return [{ text: "Fine." }];
    if (
      JSON.stringify(body.input).includes("Your voice call with them is over")
    )
      return goOver(body);
    written.push(body);
    return compose(body);
  };
  const card =
    (args, then = "It’s about tonight.") =>
    (body) =>
      results(body).length
        ? [{ text: then }]
        : [
            {
              use: "SHOW_EMAIL_DRAFT",
              args: {
                subject: "Dinner tonight",
                body: "Hi Sarah,\n\nI’ll be **late** for dinner.\n\nSam",
                ...args,
              },
            },
          ];
  // Keeps the model busy until it is let go.
  const held = (answer) => {
    const gate = Promise.withResolvers();
    compose = async (body) => {
      if (!results(body).length) await gate.promise;
      return answer(body);
    };
    return () => gate.resolve();
  };

  const begin = async () => {
    const call = randomUUID();
    const post = (op, input = {}) =>
      request("/calls?conversation=scout", { op, call, ...input });
    const read = async (op, input) => {
      const result = await post(op, input);
      assert.equal(result.status, 200, op);
      return result.json();
    };
    assert.equal((await post("start")).status, 201);
    return {
      id: call,
      post,
      say: async (text) => (await read("say", { text })).text,
      raw: (text) => read("say", { text }),
      jobs: async () => (await read("state")).jobs,
      news: () =>
        until(async () => {
          const found = await read("news");
          return found.text && found;
        }, "no news came"),
      quiet: async () => assert.deepEqual(await read("news"), {}),
      busy: () =>
        until(
          async () =>
            (await read("state")).jobs.some((j) => j.state === "working"),
          "the bot never started",
        ),
      end: () => post("end"),
    };
  };
  const drafts = () => rows("SELECT * FROM drafts ORDER BY created,step");
  const runs = () =>
    rows("SELECT * FROM runs WHERE conversation='scout' ORDER BY created");
  const sent = () =>
    provider.ran.filter((r) => /SEND|REPLY|CREATE/.test(r.tool_slug));
  const step = (what) => console.log("ok   " + what);

  // 1. It asks for what is missing, and no model is needed for that.
  const call = await begin();
  const before = plan.asked.length;
  const first = await call.raw("Hey can you write an email for me?");
  assert.match(first.text, /Who is the email for, and what should it say\?/);
  assert.equal(plan.asked.length, before);
  assert.equal((await runs()).length, 0);
  // They went on before the question was read out, which loses nothing.
  assert.equal(
    (await call.post("cut", { line: first.line, heard: "" })).status,
    200,
  );
  assert.match(await call.say("Sarah."), /What should the email to Sarah say/);
  assert.match(await call.say("Hello? Are you there?"), /I’m here.*Sarah say/);
  assert.match(await call.say("Hold on."), /Take your time.*Sarah say/);
  // Something else in between is answered, and the email still waits.
  assert.equal(
    await call.say("How are you doing today?"),
    "Doing well, thanks.",
  );
  assert.match(await call.say("Any update?"), /still need.*Sarah say/);
  assert.equal((await runs()).length, 0);
  step("it asks for what is missing and keeps the question open");

  // 2. The bot writes it in its own chat while the call goes on.
  let release = held(card());
  assert.match(
    await call.say("The email should say I'll be late for dinner tonight."),
    /On it.*email to Sarah.*card.*only you can send/,
  );
  await call.busy();
  assert.equal(
    await call.say("How are you doing today?"),
    "Doing well, thanks.",
  );
  assert.match(
    await call.say("Is the email ready?"),
    /still working on the em/,
  );
  assert.match(await call.say("Send it."), /can’t send it by voice/);
  // The same request again, however it is written, is still one email.
  assert.match(
    await call.say("hey, can you write an email for me"),
    /Who is the email for/,
  );
  await call.say("Sarah");
  await call.say("How are you doing today?");
  assert.match(
    await call.say("the email should say I'll be late for dinner tonight"),
    /already on the email to Sarah/,
  );
  release();
  const news = await call.news();
  assert.match(news.text, /email to Sarah is on its card in the chat/);
  assert.match(news.text, /needs a mailbox.*needs an address.*press Send/);
  const [run] = await runs();
  assert.deepEqual(
    [run.side_id, run.restricted, run.auth, run.id],
    [null, false, "chatgpt", news.job],
  );
  assert.equal(
    run.prompt,
    "Hey can you write an email for me?\nSarah.\nThe email should say I'll be late for dinner tonight.",
  );
  let all = await drafts();
  assert.deepEqual(
    [all[0].state, all[0].account, all[0].run],
    ["open", null, run.id],
  );
  const request1 = written[0];
  const tools = offered(request1);
  assert.ok(tools.includes("SHOW_EMAIL_DRAFT"));
  // A fact is confirmed aloud, and another bot has to be named.
  for (const name of ["remember", "pass_to_bot"])
    assert.ok(!tools.includes(name), name + " was offered");
  assert.match(JSON.stringify(request1.input), /words can be misheard/);
  step("the email came up on its card while the call went on");
  // Whatever the repeat led to is over before the next part.
  await until(
    async () =>
      !(await call.jobs()).some((j) =>
        ["waiting", "working"].includes(j.state),
      ),
    "work was left over",
  );
  assert.equal(
    (await drafts()).filter((d) => d.state === "open").length,
    1,
    "the same email waits once",
  );

  // 3. Mailboxes come and go, and what it says follows.
  await apps("key", { key: provider.key });
  const work = await connect("gmail", "Work", "sam@work.test");
  await until(
    async () => (await drafts()).findLast((d) => d.state === "open").account,
    "the card never got its mailbox",
  );
  let stands = await call.say("Is the email ready?");
  assert.match(stands, /waits on its card.*hasn’t been sent/);
  assert.ok(!/needs a mailbox/.test(stands), stands);
  await connect("slack", "Team");
  await level("full", work);
  const { accounts } = await apps("state");
  await level(
    "full",
    accounts.find((a) => a.label === "Team"),
  );
  await connect("gmail", "Personal", "sam@home.test");

  // 4. They change it aloud. The bot starts from the card.
  compose = card({
    to: "sarah@example.test",
    body: "Hi Sarah,\n\nRunning late, sorry!\n\nSam",
  });
  const count = written.length;
  // Said twice in a row it is still one change.
  assert.match(
    await call.say("Make the email shorter."),
    /changing the email to Sarah/,
  );
  assert.match(
    await call.say("Make the email shorter."),
    /already on the email to Sarah/,
  );
  let told = (await call.news()).text;
  while (!/new version/.test(told)) told = (await call.news()).text;
  assert.match(told, /new version of the email to Sarah/);
  assert.match(told, /set to go out from Gmail, Work/);
  assert.equal(written.length, count + 2);
  all = await drafts();
  assert.deepEqual(
    [all.filter((d) => d.state === "open").length, all.at(-1).args.to],
    [1, "sarah@example.test"],
  );
  assert.ok(all.slice(0, -1).every((d) => d.state === "replaced"));
  // No tool sends an email, whatever the bot may do.
  const heard = offered(written.at(-1));
  assert.ok(!heard.some((t) => /GMAIL_(?:SEND|REPLY)/.test(t)));
  assert.match(
    JSON.stringify(written.at(-1).input),
    /The emails you showed in this chat/,
  );
  assert.match(
    await call.say("What does the email say?"),
    /subject is: Dinner tonight\. It says: Hi Sarah,\s+Running late, sorry!/,
  );
  compose = card({ to: "sarah@example.test", from: "Gmail · Personal" });
  await call.say("Send the email from my personal account.");
  assert.match((await call.news()).text, /set to go out from Gmail, Personal/);
  assert.match(
    await call.say("Okay, send it."),
    /can’t send it by voice.*Press Send there/,
  );
  assert.match(
    await call.say("Did you send it?"),
    /waits on its card.*hasn’t been sent/,
  );
  assert.equal(sent().length, 0);
  assert.equal((await call.jobs()).filter((j) => j.waits).length, 1);
  step("spoken changes made new versions, and nothing was sent by voice");

  // 5. The card is the usual one. What they change there stays theirs.
  browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP 127.0.0.1:${usual} 127.0.0.1:${port}`],
  });
  const page = await browser.newPage({
    viewport: { width: 1100, height: 900 },
  });
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto(`http://127.0.0.1:${usual}/#${owner}`);
  await page.locator(".row", { hasText: "AI Scout" }).click();
  const open = page.locator(".change", {
    has: page.getByRole("button", { name: "Send", exact: true }),
  });
  await open.waitFor();
  assert.equal(await open.count(), 1);
  assert.ok(await open.getByRole("button", { name: "Discard" }).isVisible());
  if (shots) await page.screenshot({ path: shots + "card.png" });
  // Nobody typed any of this, so it doesn't look like that.
  assert.equal(
    await page
      .locator(".turn")
      .getByText("Hey can you write an email for me?")
      .count(),
    0,
  );
  await open.getByRole("textbox", { name: "Subject" }).fill("Dinner at eight");
  await until(
    async () => (await drafts()).at(-1).args.subject === "Dinner at eight",
    "the change on the card wasn’t kept",
  );
  if (shots) await page.screenshot({ path: shots + "card.png" });
  compose = card({
    to: "sarah@example.test",
    body: "Hi Sarah,\n\nLate. Sorry!",
  });
  assert.match(
    await call.say("Make the email even shorter."),
    /changing the email/,
  );
  await call.news();
  assert.equal((await drafts()).at(-1).args.subject, "Dinner at eight");
  await until(async () => (await open.count()) === 1, "two cards are open");
  // What they decide on the card is what the bot says from then on.
  await open.getByRole("button", { name: "Discard", exact: true }).click();
  await until(
    async () => (await drafts()).at(-1).state === "discarded",
    "the card wasn’t discarded",
  );
  assert.match(
    await call.say("Was the email sent?"),
    /You discarded the email to Sarah, so it wasn’t sent/,
  );
  assert.equal((await call.jobs()).filter((j) => j.waits).length, 0);
  step("the card can be changed by hand and by voice");

  // 6. They call it off while it is being written.
  release = held(card({ to: "leo@example.test" }));
  await call.say("Write an email to Leo saying the match is off.");
  await call.busy();
  const { length } = await drafts();
  assert.match(
    await call.say("Never mind the email."),
    /stopped the email to Leo/,
  );
  release();
  assert.equal((await runs()).at(-1).status, "cancelled");
  await new Promise((ok) => setTimeout(ok, 900));
  assert.equal((await drafts()).length, length);
  await call.quiet();
  step("an email that was called off never came up");

  // 7. The bot asks something in the chat, and the answer can be spoken.
  compose = () => [{ text: "Which Ana do you mean?" }];
  await call.say("Write an email to Ana saying happy birthday.");
  assert.equal((await call.news()).text, "Which Ana do you mean?");
  compose = card({ to: "ana@example.test", subject: "Happy birthday" });
  assert.match(await call.say("Ana from the choir."), /email to Ana again/);
  assert.match((await call.news()).text, /email to Ana is on its card/);
  assert.equal((await runs()).at(-1).prompt, "Ana from the choir.");
  // A reply that fails says so, in the same words as the chat.
  compose = () => [{ fail: { code: "rate_limit_exceeded", message: "" } }];
  await call.say("Write an email to Bob saying thanks.");
  assert.match(
    (await call.news()).text,
    /^I couldn’t finish the email to Bob\. \S/,
  );
  compose = card({ to: "bob@example.test", subject: "Thanks" });
  assert.match(await call.say("Try again."), /try the email to Bob again/);
  assert.match((await call.news()).text, /email to Bob is on its card/);
  assert.equal(
    (await runs()).at(-1).prompt,
    "Write an email to Bob saying thanks.",
  );
  // Too late to stop it: the card is there, so it says so.
  const ending = Promise.withResolvers();
  compose = async (body) => {
    if (results(body).length) await ending.promise;
    return card({ to: "kim@example.test", subject: "Kim" })(body);
  };
  await call.say("Write an email to Kim saying hi.");
  await until(
    async () => (await drafts()).at(-1).args.subject === "Kim",
    "the email to Kim never came",
  );
  assert.match(
    await call.say("Never mind the email."),
    /already on its card in the chat.*hasn’t been sent/,
  );
  ending.resolve();
  step("questions, answers and failures were told as they are");

  // 8. The model notices a request that the rules don't know.
  compose = card({ to: "mia@example.test", subject: "Running late" });
  chatter = () => [
    { text: "Sure. LOOKUP: Write an email to Mia saying they are late." },
  ];
  assert.match(
    await call.say("Could you drop Mia a line that I'm late?"),
    /email to Mia on a card/,
  );
  assert.match((await call.news()).text, /email to Mia is on its card/);
  assert.equal(
    (await runs()).at(-1).prompt,
    "Could you drop Mia a line that I'm late?",
  );
  chatter = () => [{ text: "Doing well, thanks." }];
  step("a request in other words became a card too, in their own words");

  // 9. Drafts are off for this bot, so nothing is asked of a model.
  await apps("mailRule", { do: "drafting", on: false });
  let asked = plan.asked.length;
  assert.match(
    await call.say("Write an email to Bob saying thanks again."),
    /turned off for me.*Permissions/,
  );
  assert.equal(plan.asked.length, asked);
  await apps("mailRule", { do: "drafting", on: true });

  // 10. A bot that was moved to a key in the meantime writes nothing.
  release = held(card({ to: "tom@example.test" }));
  await call.say("Write an email to Tom saying hello.");
  await call.busy();
  await call.say("Write an email to Zoe saying hello.");
  await pool.query(
    "UPDATE bots SET auth='api-key' FROM conversations c WHERE c.bot=bots.id AND c.id='scout'",
  );
  const total = (await runs()).length;
  release();
  const words = [(await call.news()).text, (await call.news()).text].join("\n");
  assert.match(words, /email to Tom is on its card/);
  assert.match(words, /couldn’t finish the email to Zoe/);
  assert.equal((await runs()).length, total, "a key was used");
  // On a key an email stays text beside the call, and says so.
  assert.match(
    await call.say("Write an email to Zoe saying good night."),
    /can’t make an email card without ChatGPT or Claude/,
  );
  assert.deepEqual(
    (
      await rows(
        "SELECT handoff,posted FROM call_jobs WHERE call=$1 ORDER BY created DESC LIMIT 1",
        call.id,
      )
    )[0],
    { handoff: null, posted: false },
  );
  await pool.query(
    "UPDATE bots SET auth='chatgpt' FROM conversations c WHERE c.bot=bots.id AND c.id='scout'",
  );
  step("no key was billed for an email from a call");

  // 11. They hang up with a question open. The bot hears what is missing when it
  // goes over the call, and says so in the chat like any other reply.
  const over = async (id) => {
    const [job] = await until(async () => {
      const found = await rows(
        "SELECT j.id,j.state,r.status,r.side_id,r.restricted FROM call_jobs j LEFT JOIN runs r ON r.id=j.id WHERE j.call=$1 AND j.handoff='recap'",
        id,
      );
      return ["done", "failed"].includes(found[0]?.state) && found;
    }, "the bot never went over the call");
    const [{ text }] = await rows(
      "SELECT string_agg(value,'' ORDER BY seq) AS text FROM events WHERE run=$1 AND kind='text'",
      job.id,
    );
    return { ...job, text };
  };
  const last = await begin();
  await last.say("Can you write an email to my landlord?");
  recount = () => [{ text: "What should the email to your landlord say?" }];
  assert.equal((await last.end()).status, 200);
  const end = await over(last.id);
  assert.deepEqual(
    [end.state, end.side_id, end.restricted, end.text],
    ["done", null, false, "What should the email to your landlord say?"],
  );
  assert.match(
    recaps.at(-1),
    /didn’t write the email to your landlord yet.*Person: Can you write/s,
  );
  // One that was complete goes on after they hang up.
  compose = card({ to: "leo@example.test", subject: "Match" });
  const quick = await begin();
  await quick.say("After this call, write an email to Leo saying well played.");
  await quick.end();
  await until(
    async () => (await drafts()).at(-1).args.subject === "Match",
    "the email after the call never came",
  );
  await open.filter({ hasText: "Match" }).or(open.last()).last().waitFor();
  if (shots) await page.screenshot({ path: shots + "after.png" });
  assert.deepEqual(problems, []);
  assert.equal(sent().length, 0, "something was sent");
  assert.ok((await drafts()).every((d) => d.state !== "sent"));
  await over(quick.id);
  step("hanging up lost nothing, and no email was ever sent");

  // 12. Anything else goes to the same chat, with everything the bot can use. A
  // change waits for a yes on screen, also with full access, and the call says so.
  const slack = (await apps("state")).accounts.find((a) => a.label === "Team");
  const posted = () =>
    provider.ran.filter((r) => r.tool_slug === "SLACK_SEND_MESSAGE").length;
  const postIt = (body) =>
    results(body).length
      ? [
          {
            text: /Not approved|declined|discarded/i.test(results(body)[0])
              ? "Okay, I left it."
              : "I told the team that you’re late.",
          },
        ]
      : [
          {
            use: "SLACK_SEND_MESSAGE_" + slack.id.slice(0, 8),
            args: { channel: "C0123456789", markdown_text: "Sam is late." },
          },
        ];
  compose = postIt;
  chatter = () => [
    { text: "LOOKUP: Post in the team channel on Slack that Sam is late." },
  ];
  const work2 = await begin();
  assert.match(await work2.say("Let the team know I'm late."), /On it/);
  const ok = await work2.news();
  assert.match(ok.text, /^I need your OK first: .*Slack.*waiting in the chat/);
  assert.equal(ok.job, undefined);
  const [waits] = await work2.jobs();
  assert.deepEqual([waits.asks, waits.news], [true, false]);
  assert.match(await work2.say("Yes."), /can’t take that by voice/);
  assert.match(await work2.say("Any update?"), /need your OK in the chat/);
  assert.equal(posted(), 0, "a spoken yes was enough");
  const allow = page
    .locator(".change")
    .last()
    .getByRole("button")
    .filter({ hasNotText: /Discard|Cancel|Don/ })
    .last();
  await page.getByText("You said this on a call").waitFor();
  if (shots) await page.screenshot({ path: shots + "ok.png" });
  await allow.click();
  assert.equal((await work2.news()).text, "I told the team that you’re late.");
  assert.equal(posted(), 1);
  step("a change in an app waited for a yes on screen, then it was read out");

  // 13. The web and longer texts. Short answers are read out, the rest is there.
  const last2 = () => written.at(-1);
  compose = () => [{ text: "It’s 12 degrees and dry in Lisbon." }];
  assert.match(
    await work2.say("What's the weather like in Lisbon today?"),
    /check|look|find out/,
  );
  assert.equal((await work2.news()).text, "It’s 12 degrees and dry in Lisbon.");
  assert.ok((last2().tools ?? []).some((t) => t.type === "web_search"));
  assert.match(JSON.stringify(last2().input), /read out to them on the call/);
  compose = () => [{ text: "- Socks\n- Passport\n- Charger" }];
  await work2.say("Write a packing list for Lisbon.");
  assert.equal(
    (await work2.news()).text,
    "The packing list for Lisbon is ready. It’s in the chat.",
  );
  await page.locator(".turn").getByText("Passport").waitFor();
  assert.equal(
    await page.locator(".turn").getByText("Write a packing list").count(),
    0,
  );
  // It asks something back, and the answer goes to the same chat.
  compose = () => [{ text: "Which Friday do you mean?" }];
  await work2.say("Can you check my calendar for Friday?");
  assert.equal((await work2.news()).text, "Which Friday do you mean?");
  compose = () => [{ text: "You’re free all day." }];
  assert.match(await work2.say("The next one."), /one moment/);
  assert.equal((await work2.news()).text, "You’re free all day.");
  assert.equal((await runs()).at(-1).prompt, "The next one.");
  // Called off halfway.
  release = held(() => [{ text: "Too late." }]);
  await work2.say("Write a poem about the sea.");
  await work2.busy();
  assert.match(await work2.say("Never mind that."), /stopped that/);
  release();
  await work2.quiet();
  step("lookups, texts, questions and changes of mind went through the chat");

  // 14. They hang up. The bot reads the call and does what was missed.
  chatter = () => [{ text: "That sounds good." }];
  await work2.say("After this call, send me a short joke in the chat.");
  recount = (body) =>
    results(body).length
      ? postIt(body)
      : [
          { text: "You’re off to Lisbon on Friday. Here’s your joke. " },
          ...postIt(body),
        ];
  await work2.end();
  await page.locator(".turn").getByText("Here’s your joke").waitFor();
  // Also here nothing changes without them.
  const discard = page
    .locator(".change")
    .last()
    .getByRole("button", { name: /Discard|Cancel|Don/ });
  await discard.waitFor();
  assert.equal(posted(), 1);
  await discard.click();
  assert.equal((await over(work2.id)).state, "done");
  assert.equal(posted(), 1);
  assert.match(recaps.at(-1), /packing list for Lisbon.*Done\. The answer is/s);
  assert.match(recaps.at(-1), /poem about the sea.*called off/s);
  assert.match(recaps.at(-1), /open.*short joke/s);
  // It is named after what was said, or after work with a name of its own.
  const [{ title }] = await rows(
    "SELECT title FROM calls WHERE id=$1",
    work2.id,
  );
  assert.equal(title, "Weather");
  if (shots) await page.screenshot({ path: shots + "recap.png" });
  // The bot can't be reached, so Posse's own note says what is open.
  recount = () => [{ fail: { code: "rate_limit_exceeded", message: "" } }];
  const poor = await begin();
  await poor.say("Can you write an email to my landlord?");
  await poor.end();
  assert.equal((await over(poor.id)).state, "failed");
  await page
    .locator(".turn")
    .getByText("I didn’t write the email to your landlord")
    .waitFor();
  // Small talk needs no recap.
  const chat = await begin();
  await chat.say("How are you doing today?");
  await chat.say("Thanks, bye.");
  await chat.end();
  await until(
    async () =>
      (await rows("SELECT FROM calls WHERE id=$1 AND reviewed", chat.id))
        .length,
    "the call was never named",
  );
  assert.equal(
    (await rows("SELECT FROM call_jobs WHERE call=$1", chat.id)).length,
    0,
  );
  assert.deepEqual(problems, []);
  step("the bot went over the call, and small talk was left alone");
  console.log("Passed: emails and other work from a call");
} catch (error) {
  process.exitCode = 1;
  console.error(error);
} finally {
  await browser?.close();
  // The way Posse quits.
  if (pool) {
    // Its database would take SIGTERM as its own.
    process.emit("disconnect");
    for (let i = 0; i < 100 && !(pool.ended && !pool.totalCount); i++)
      await new Promise((ok) => setTimeout(ok, 50));
  }
  await database.stop();
  fixture.close();
  rmSync(root, { recursive: true, force: true });
}
