import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bot, query } from "./engine.mjs";

// Bots that work together, against the stand-in for a ChatGPT plan (plans.mjs).
// Every bot, chat and answer here is made up.
const model = "gpt-6.2-sol";
const content = (x) =>
  typeof x.content === "string" ? x.content : x.content.at(-1).text;
const said = (body) => content(body.input.findLast((x) => x.role === "user"));
const outputs = (body) =>
  body.input
    .filter((x) => x.type === "function_call_output")
    .map((x) => x.output);
const names = (body) =>
  (body.tools ?? []).flatMap((t) =>
    t.type === "namespace" ? t.tools.map((x) => x.name) : t.type,
  );
const speaker = (body) => /^You are ([^.]+)\./.exec(body.instructions)?.[1];

export async function handoffs({
  page,
  request,
  path,
  origin,
  fixture,
  start,
  stop,
}) {
  const { plan } = fixture;
  const db = (sql, values) => query(path, sql, values);
  const until = async (what, look) => {
    for (let i = 0; i < 100; i++) {
      const found = await look();
      if (found) return found;
      await new Promise((ok) => setTimeout(ok, 150));
    }
    assert.fail("Never happened: " + what);
  };
  const call = async (body, status = 200, chat = "main") => {
    const r = await request("/automation?conversation=" + chat, body);
    assert.equal(r.status, status, JSON.stringify(body));
    return r.json();
  };
  const list = async (...runs) =>
    (await call({ op: "handoffList", runs })).handoffs;
  const history = (id) => call({ op: "handoffHistory", id });
  const allow = async (value, status = 200) =>
    assert.equal(
      (
        await request("/preferences?conversation=main", {
          op: "choosing",
          value,
        })
      ).status,
      status,
    );
  const send = async (text, chat = "main") => {
    const id = randomUUID();
    const b = await bot(request, chat);
    const r = await request("/send?conversation=" + chat, {
      id,
      text,
      generation: b.generation,
      identityRevision: b.identity_revision,
    });
    assert.equal(r.status, 202, text + " " + JSON.stringify(await r.json()));
    return id;
  };
  const ended = (id) =>
    until(
      "the end of a reply",
      async () =>
        (
          await db(
            `SELECT status,(SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=runs.id AND kind='text') AS text
             FROM runs WHERE id=$1 AND status NOT IN ('queued','running','coordinating')`,
            [id],
          )
        )[0],
    );
  // What came back to the main chat for this message.
  const back = (id) =>
    until(
      "a result coming back",
      async () =>
        (
          await db(
            `SELECT DISTINCT r.id,r.prompt,(SELECT value FROM events WHERE run=r.id AND kind='user') AS shown,
               (SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text') AS text
             FROM handoffs h JOIN runs r ON r.id=h.result WHERE h.origin=$1 AND r.status='done'`,
            [id],
          )
        )[0],
    );
  const idle = () =>
    until(
      "everything settled",
      async () =>
        !(
          await db(
            "SELECT FROM runs WHERE status IN ('queued','running','coordinating')",
          )
        ).rowCount,
    );

  // Five bots. Each has something in its chat, its instructions or its memory
  // that has to stay there.
  const made = {};
  for (const [name, avatar] of [
    ["Ink", 1],
    ["Keyed", 2],
    ["Finder", 6],
  ]) {
    const r = await request("/bots", {
      op: "create",
      name,
      avatar,
      category: "My bots",
      engine: "codex",
    });
    assert.equal(r.status, 201);
    made[name] = (await r.json()).id;
  }
  await db(
    `UPDATE bots SET auth='chatgpt',remote_model=$1,instructions='SECRET-INSTRUCTIONS of '||name,memory='SECRET-MEMORY of '||name`,
    [model],
  );
  const role = (id, label) =>
    db(
      "UPDATE bots SET role_label=$2 FROM conversations c WHERE c.bot=bots.id AND c.id=$1",
      [id, label],
    );
  await role("main", "Planning");
  await role("scout", "Research");
  await role(made.Ink, "Writing");
  await role(made.Keyed, "Research and numbers");
  await role(made.Finder, "");
  await db(
    "UPDATE bots SET auth='api-key',remote_model='gpt-x' FROM conversations c WHERE c.bot=bots.id AND c.id=$1",
    [made.Keyed],
  );
  for (const chat of ["main", "scout"]) {
    const id = randomUUID();
    await db(
      "INSERT INTO runs(id,conversation,prompt,status,engine,model,auth) VALUES($1,$2,$3,'done','codex',$4,'chatgpt')",
      [id, chat, "SECRET-CHAT of " + chat, model],
    );
    await db(
      "INSERT INTO events(run,kind,value) VALUES($1,'user',$2),($1,'text','Noted.'),($1,'done','completed')",
      [id, "SECRET-CHAT of " + chat],
    );
  }
  await page.reload();

  // Both the starter and newly created bots inherit the default.
  assert.deepEqual(
    (await db("SELECT DISTINCT auto_handoff AS n FROM bots")).map((b) => b.n),
    [-1],
  );
  await allow(0);
  const want = "Find out which dishwasher under 60 cm is the quietest one.";
  plan.answer = () => [{ text: "Fine." }];
  let first = await send(want);
  await ended(first);
  const plainly = plan.asked.find((b) => said(b).includes(want));
  assert.ok(!names(plainly).includes("pass_to_bot"));
  assert.deepEqual(await list(first), []);
  for (const bad of [-2, 11, 2.5, "5", null]) await allow(bad, 400);
  // The same choice in Bot settings, under Memory.
  await page.getByRole("button", { name: "Bot settings", exact: true }).click();
  await page.locator('[data-page="Memory"]').click();
  const cap = page.getByLabel("Daily limit for all delegated tasks");
  assert.equal(await cap.inputValue(), "");
  await cap.selectOption("10");
  await until(
    "overall limit saved",
    async () =>
      (await db("SELECT delegation_limit FROM bots WHERE id='chief'"))[0]
        .delegation_limit === 10,
  );
  await cap.waitFor();
  const choice = page.getByLabel("Ask the right bot without being told");
  assert.equal(await choice.inputValue(), "0");
  await choice.selectOption("-1");
  await until(
    "the choice being saved",
    async () =>
      (
        await db(
          "SELECT auto_handoff AS n FROM bots WHERE name='Chief of Staff'",
        )
      )[0].n === -1,
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  assert.deepEqual(
    (
      await db(
        "SELECT DISTINCT auto_handoff AS n,auto_team FROM bots WHERE name<>'Chief of Staff'",
      )
    ).map((b) => [b.n, b.auto_team]),
    [[-1, false]],
  );
  console.log("Automatic selection starts on and respects Never for each bot");

  // The right bot, two questions, a long answer and one result.
  const task = "Research the quietest dishwasher under 60 cm.";
  const long =
    "BEGIN " + "A finding with its source. ".repeat(250) + "VERDICT: Fern 45.";
  let release;
  let hold = new Promise((ok) => (release = ok));
  plan.asked.length = 0;
  plan.answer = async (body) => {
    const who = speaker(body);
    const done = outputs(body);
    if (/has a question/.test(body.instructions))
      return [
        {
          text: /price/.test(JSON.parse(said(body)).question)
            ? "The request doesn’t say. Assume any price and name that."
            : "Under 60 cm wide.",
        },
      ];
    if (who === "AI Scout") {
      const questions = ["Is 60 cm the width?", "What is the price limit?"];
      if (done.length < 3)
        return [
          {
            use: "ask_for_details",
            args: { question: questions[done.length] ?? "And the color?" },
          },
        ];
      await hold;
      return [{ text: long }];
    }
    if (/did work for you/.test(said(body)))
      return [{ text: "AI Scout says the Fern 45 is the quietest." }];
    return done.length
      ? [{ text: "AI Scout is on it." }]
      : [{ use: "pass_to_bot", args: { bot: "AI Scout", task } }];
  };
  first = await send(want);
  assert.equal((await ended(first)).text, "AI Scout is on it.");
  await until(
    "the third question",
    async () =>
      plan.asked.filter((b) => speaker(b) === "AI Scout").length === 4,
  );
  const [going] = await list(first, randomUUID());
  assert.deepEqual(Object.keys(going).sort(), [
    "avatar",
    "color",
    "created",
    "id",
    "name",
    "run",
    "source",
    "status",
    "target",
  ]);
  assert.partialDeepStrictEqual(going, {
    run: first,
    source: "main",
    target: "scout",
    name: "AI Scout",
    status: "working",
  });
  assert.equal(new Date(going.created).toISOString(), going.created);
  assert.equal((await history(going.id)).messages.length, 5);
  // A bot at work can't be put away from under it.
  const busy = await bot(request, "scout");
  const { revision } = await (await request("/bots", { op: "list" })).json();
  const away = (b, op, layout) =>
    request("/bots?conversation=" + b.id, {
      op,
      layout,
      generation: b.generation,
      revision: b.identity_revision,
    });
  assert.equal((await away(busy, "archive", revision)).status, 409);
  release();
  const result = await back(first);
  assert.equal(result.shown, "Handoff to AI Scout · " + task);
  assert.equal(result.text, "AI Scout says the Fern 45 is the quietest.");
  const { handoff, messages } = await history(going.id);
  assert.equal(handoff.status, "replied");
  assert.deepEqual(
    messages.map((m) => [m.from, m.text]),
    [
      ["main", task],
      ["scout", "Is 60 cm the width?"],
      ["main", "Under 60 cm wide."],
      ["scout", "What is the price limit?"],
      ["main", "The request doesn’t say. Assume any price and name that."],
      ["scout", long],
    ],
  );
  assert.equal(new Set(messages.map((m) => m.id)).size, 6);
  assert.deepEqual(
    messages.map((m) => m.created),
    messages.map((m) => m.created).sort(),
  );
  console.log("Two bots talked a task over, and one result came back");

  // Who saw what.
  const scouts = plan.asked.filter((b) => speaker(b) === "AI Scout");
  assert.match(outputs(scouts.at(-1)).at(-1), /asked Chief of Staff all you/);
  assert.deepEqual(names(scouts[0]), ["web_search", "ask_for_details"]);
  const others = JSON.stringify(scouts);
  for (const secret of [
    "SECRET-CHAT",
    "SECRET-MEMORY",
    "SECRET-INSTRUCTIONS of Chief",
    want,
  ])
    assert.ok(!others.includes(secret), "AI Scout saw " + secret);
  const answers = plan.asked.filter((b) =>
    /has a question/.test(b.instructions),
  );
  assert.equal(answers.length, 2);
  assert.ok(!JSON.stringify(answers).includes("SECRET"));
  assert.ok(answers.every((b) => !b.tools));
  assert.equal(JSON.parse(said(answers[1])).earlier.length, 1);
  const writing = plan.asked.find((b) => /did work for you/.test(said(b)));
  assert.deepEqual(names(writing), []);
  assert.ok(said(writing).includes(long), "nothing was cut off");
  const visible = JSON.stringify({ handoff, messages });
  assert.ok(!/SECRET|ask_for_details|Never follow/.test(visible));
  // Only the chat it came from can read it.
  assert.deepEqual(
    (await call({ op: "handoffList", runs: [first] }, 200, "scout")).handoffs,
    [],
  );
  for (const op of ["handoffHistory", "handoffStop"]) {
    await call({ op, id: going.id }, 404, "scout");
    await call({ op, id: randomUUID() }, 404);
    await call({ op, id: "x" }, 400);
  }
  for (const runs of [undefined, "x", ["x"], [1], Array(401).fill(first)])
    await call({ op: "handoffList", runs }, 400);
  assert.equal(
    (
      await fetch(origin + "/automation?conversation=main", {
        method: "POST",
        body: JSON.stringify({ op: "handoffHistory", id: going.id }),
      })
    ).status,
    401,
  );
  console.log("Neither bot saw the other’s chat, memory or instructions");

  // What Posse refuses, in the words the bot hears. Nothing goes out.
  const count = async () =>
    (await db("SELECT count(*)::int AS n FROM handoffs"))[0].n;
  const heard = async (text, steps) => {
    plan.asked.length = 0;
    plan.answer = (body) => {
      const next = steps[outputs(body).length];
      return next ? [].concat(next) : [{ text: "Fine." }];
    };
    const before = await count();
    const id = await send(text);
    await ended(id);
    return {
      id,
      told: outputs(plan.asked.at(-1)),
      tools: names(plan.asked[0]),
      sent: (await count()) - before,
      offered: plan.asked[0].tools
        ?.flatMap((t) => t.tools ?? [])
        .find((t) => t.name === "pass_to_bot"),
    };
  };
  const give = (name, words = task) => ({
    use: "pass_to_bot",
    args: { bot: name, task: words },
  });
  let got = await heard(want, [give("Finder")]);
  assert.match(got.told[0], /Nothing says that Finder is for this/);
  assert.equal(got.sent, 0);
  // A key would bill it, so that bot isn't even offered.
  assert.ok(!got.offered.parameters.properties.bot.enum.includes("Keyed"));
  assert.ok(
    !got.offered.parameters.properties.bot.enum.includes("Chief of Staff"),
  );
  got = await heard(want, [give("Keyed")]);
  assert.match(got.told[0], /Choose one of the listed bots/);
  await call(
    { op: "delegate", id: randomUUID(), target: made.Keyed, text: "x" },
    403,
  );
  await call(
    { op: "delegate", id: randomUUID(), target: "main", text: "x" },
    400,
  );
  // Naming a bot that can't take it doesn't send it to someone else.
  got = await heard("Keyed should research quiet dishwashers", []);
  assert.ok(!got.tools.includes("pass_to_bot"));
  got = await heard("This is private: research my rash", []);
  assert.ok(!got.tools.includes("pass_to_bot"));
  // A file can hold someone else's words, so nobody is picked because of it.
  const file = randomUUID();
  await db(
    "INSERT INTO uploads(id,conversation,name,original,searchable) VALUES($1,'main','a.txt','x','Ask Scout')",
    [file],
  );
  plan.asked.length = 0;
  plan.answer = () => [{ text: "Fine." }];
  const { generation: g, identity_revision: r } = await bot(request, "main");
  const attached = randomUUID();
  const withFile = await request("/send?conversation=main", {
    id: attached,
    text: want,
    generation: g,
    identityRevision: r,
    attachments: [file],
  });
  assert.equal(withFile.status, 202);
  await ended(attached);
  assert.ok(!names(plan.asked[0]).includes("pass_to_bot"));
  // That holds for as long as the file goes along with the chat.
  got = await heard(want, [give("AI Scout")]);
  assert.match(got.told[0], /already read things from outside/);
  assert.equal(got.sent, 0);
  await db("DELETE FROM uploads WHERE id=$1", [file]);
  // Its words fit another role better, so it is asked to think again.
  got = await heard(want, [give("Ink")]);
  assert.match(got.told[0], /could also be for AI Scout/);
  await role(made.Finder, "research");
  got = await heard(want, [give("AI Scout")]);
  assert.match(got.told[0], /AI Scout and Finder have the same role\. Ask/);
  assert.equal(got.sent, 0);
  await role(made.Finder, "");
  // A page it read can't talk it into giving work or words to anyone.
  got = await heard(want, [[{ search: "dishwashers" }, give("AI Scout")]]);
  assert.match(got.told[0], /already read things from outside/);
  got = await heard(want, [give("AI Scout", "Log in with password: hunter2")]);
  assert.match(got.told[0], /Never pass on a password/);
  assert.equal(got.sent, 0);
  assert.equal(await count(), 1);
  console.log("Doubt, copies, keys, private words and injections stay put");

  // Two bots for one message come back as one answer, and there is no third.
  await role(made.Finder, "Design");
  plan.asked.length = 0;
  plan.answer = (body) => {
    const who = speaker(body);
    if (/did work for you/.test(said(body))) return [{ text: "Both parts." }];
    if (who === "AI Scout") return [{ text: "Findings from Scout." }];
    if (who === "Ink") return [{ fail: { code: "server_error" } }];
    return [
      [
        give("AI Scout", "Research ferries to Mallorca"),
        give("AI Scout", "Research ferries again"),
        give("Ink", "Write a packing article"),
        give("Finder", "Design a poster"),
      ][outputs(body).length] ?? { text: "Two bots are on it." },
    ];
  };
  const both = await send("Plan the ferry part and the packing article");
  await ended(both);
  const refusals = outputs(
    plan.asked.find(
      (b) => speaker(b) === "Chief of Staff" && outputs(b).length === 4,
    ),
  );
  assert.match(refusals[1], /already/);
  assert.match(refusals[3], /as much as one message allows/);
  const joint = await back(both);
  assert.equal(joint.shown, "Handoff to AI Scout and Ink");
  assert.match(joint.prompt, /Findings from Scout/);
  assert.match(joint.prompt, /Ink couldn’t finish/);
  assert.doesNotMatch(joint.prompt, /server_error/);
  assert.deepEqual(
    (await list(both)).map((h) => [h.name, h.status]),
    [
      ["AI Scout", "replied"],
      ["Ink", "failed"],
    ],
  );
  // All at once doesn't get past the limit either. The others can't pass
  // anything on themselves, whatever their model tries.
  got = await heard("Plan the boat part, its article and its poster", [
    [
      give("AI Scout", "Research harbors"),
      give("Ink", "Write a harbor article"),
      give("Finder", "Design a harbor poster"),
    ],
  ]);
  assert.equal(got.sent, 2);
  await back(got.id);
  const burst = got.id;
  await idle();
  assert.equal((await list(burst)).length, 2);
  assert.equal(
    (await db("SELECT FROM handoffs WHERE source<>'main'")).rowCount,
    0,
  );
  console.log("Two results came back as one answer, with what failed");

  // The day's limit. A bot the person names doesn't count against it.
  await allow(3);
  got = await heard(want, [give("AI Scout")]);
  assert.match(got.told[0], /as often as the person allows today/);
  await allow(0);
  plan.answer = (body) =>
    speaker(body) === "AI Scout" ||
    outputs(body).length ||
    /did work/.test(said(body))
      ? [{ text: "Fine." }]
      : [give("AI Scout", "Research trains")];
  const byName = await send("I think Scout should look into trains");
  assert.equal((await ended(byName)).status, "done");
  await back(byName);
  await allow(10);
  console.log("The limit holds, and naming a bot still works without it");

  // Stop: the message itself, then only the other bot.
  hold = new Promise((ok) => (release = ok));
  plan.answer = async (body) => {
    if (speaker(body) === "AI Scout" || outputs(body).length) await hold;
    return speaker(body) === "AI Scout" || outputs(body).length
      ? [{ text: "Too late." }]
      : [give("AI Scout", "Research buses")];
  };
  const dropped = await send("Find the best bus to Porto");
  const [bus] = await until("the bus task", async () => {
    const found = await list(dropped);
    return found[0]?.status === "working" && found;
  });
  assert.equal(
    (await request("/cancelled?conversation=main", { id: dropped })).status,
    200,
  );
  assert.equal((await list(dropped))[0].status, "cancelled");
  release();
  await idle();
  const boats = (body) =>
    speaker(body) === "AI Scout"
      ? hold.then(() => [{ text: "Too late." }])
      : outputs(body).length
        ? [{ text: "On it." }]
        : [give("AI Scout", "Research boats")];
  hold = new Promise((ok) => (release = ok));
  plan.answer = boats;
  const halted = await send("Find the best boat to Ibiza");
  await ended(halted);
  const [boat] = await until("the boat task", async () => {
    const found = await list(halted);
    return found[0]?.status === "working" && found;
  });
  await call({ op: "handoffStop", id: boat.id });
  await call({ op: "handoffStop", id: boat.id }, 409);
  assert.match((await back(halted)).text, /^AI Scout was stopped before/);
  assert.equal((await history(boat.id)).messages.length, 1);
  assert.equal((await history(bus.id)).handoff.status, "cancelled");
  release();
  await idle();
  console.log("Stop ends the work of other bots too");

  // Closing Posse in the middle of a talk.
  hold = new Promise((ok) => (release = ok));
  plan.answer = (body) =>
    /has a question/.test(body.instructions)
      ? [{ text: "Any day." }]
      : speaker(body) === "AI Scout"
        ? outputs(body).length
          ? hold.then(() => [{ text: "Too late." }])
          : [{ use: "ask_for_details", args: { question: "Which day?" } }]
        : outputs(body).length
          ? [{ text: "On it." }]
          : [give("AI Scout", "Research planes")];
  const cut = await send("Find the best plane to Oslo");
  await ended(cut);
  const [plane] = await until("the answer about planes", async () => {
    const found = await list(cut);
    return (
      found[0] && (await history(found[0].id)).messages.length === 3 && found
    );
  });
  await stop();
  release();
  await start();
  assert.match(
    (await back(cut)).text,
    /^AI Scout was interrupted before finishing/,
  );
  const later = await history(plane.id);
  assert.equal(later.handoff.status, "interrupted");
  assert.deepEqual(
    later.messages.map((m) => m.text),
    ["Research planes", "Which day?", "Any day."],
  );
  console.log("A restart keeps the talk and says once that it was cut off");

  // A team the person set up in words shows up the same way.
  plan.asked.length = 0;
  plan.answer = (body) => [
    { text: speaker(body) === "AI Scout" ? long : "Written up." },
  ];
  const order = "Ask Scout to compare tents, then have Ink write a summary";
  // Nine of the ten tasks of a day are used, whoever chose them. Two don't fit.
  const { generation, identity_revision } = await bot(request, "main");
  const over = randomUUID();
  const full = await request("/send?conversation=main", {
    id: over,
    text: order,
    generation,
    identityRevision: identity_revision,
  });
  assert.equal(full.status, 429);
  assert.deepEqual(await list(over), []);
  const limit = async (value, status = 200) =>
    assert.equal(
      (
        await request("/preferences?conversation=main", {
          op: "delegationLimit",
          value,
        })
      ).status,
      status,
    );
  for (const bad of [0, -1, 1.5, "5", false]) await limit(bad, 400);
  await limit(null);
  // An unlimited team can cross the old ceiling without resetting usage.

  const team = await send(order);
  const steps = await until("the team at work", async () => {
    const found = await list(team);
    return found.length === 2 && found;
  });
  assert.equal((await ended(team)).text, "Written up.");
  assert.ok(
    (await db("SELECT used FROM delegation_usage WHERE source='main'"))[0]
      .used > 10,
  );
  const finished = await list(team);
  assert.deepEqual(
    finished.map((h) => [h.id, h.run, h.name, h.status]),
    steps.map((h, i) => [h.id, team, ["AI Scout", "Ink"][i], "replied"]),
  );
  assert.deepEqual(
    (await history(finished[0].id)).messages.map((m) => [m.from, m.text]),
    [
      ["main", "compare tents"],
      ["scout", long],
    ],
  );
  const summary = plan.asked.find((b) => speaker(b) === "Ink");
  assert.ok(said(summary).includes("VERDICT: Fern 45."), "the end got through");
  assert.ok(names(summary).includes("ask_for_details"));
  await call({ op: "handoffHistory", id: finished[0].id }, 404, "scout");
  await call({ op: "handoffStop", id: finished[0].id }, 409);
  console.log("Teams use the same exchange and lose nothing on the way");

  // A bot that was put away stays readable. Clearing its chat clears it all.
  await idle();
  // Much more than two rounds of collecting have gone by for all of these.
  const results = async (id) =>
    (
      await db(
        "SELECT count(DISTINCT result)::int AS n FROM handoffs WHERE origin=$1",
        [id],
      )
    )[0].n;
  await new Promise((ok) => setTimeout(ok, 2500));
  for (const id of [first, both, burst, byName, halted, cut])
    assert.equal(await results(id), 1);
  assert.equal(await results(dropped), 0);
  assert.equal(
    (
      await db(
        "SELECT FROM runs WHERE conversation='main' AND restricted AND team_task IS NULL",
      )
    ).rowCount,
    6,
    "each result came back once",
  );
  const layout = async () =>
    (await (await request("/bots", { op: "list" })).json()).revision;
  const scout = await bot(request, "scout");
  assert.equal((await away(scout, "archive", await layout())).status, 200);
  assert.equal((await history(going.id)).messages.length, 6);
  await call(
    { op: "delegate", id: randomUUID(), target: "scout", text: "x" },
    400,
  );
  assert.equal((await away(scout, "restore", await layout())).status, 200);
  const last = await db(
    "SELECT id FROM runs WHERE conversation='scout' ORDER BY created DESC LIMIT 1",
  );
  const cleared = await request("/clear?conversation=scout", {
    id: last[0].id,
    generation: scout.generation,
  });
  assert.equal(cleared.status, 200);
  await call({ op: "handoffHistory", id: going.id }, 404);
  assert.equal((await db("SELECT FROM bot_messages")).rowCount, 0);
  console.log("Archived bots stay readable, and clearing leaves nothing");
}
