import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { bot, query } from "./engine.mjs";

// A stand-in for the service behind a ChatGPT plan. It runs on this computer,
// so no account is touched and nobody's allowance is used.
export async function fixture() {
  const asked = [];
  const plan = { asked, answer: () => [{ text: "Fine." }] };
  const server = createServer(async (req, res) => {
    if (req.url === "/v1/models" && plan.down)
      return void res.writeHead(503).end();
    if (req.url === "/v1/models")
      return void res.end(
        JSON.stringify({
          models: [
            {
              slug: "gpt-6.2-sol",
              visibility: "list",
              default_reasoning_level: "medium",
              supported_reasoning_levels: [
                { effort: "low" },
                { effort: "medium" },
                { effort: "high" },
              ],
              available_access_programs: {
                cyber: ["standard", "daybreak_blue"],
              },
            },
          ],
        }),
      );
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    asked.push(body);
    if (plan.out) return void res.writeHead(503).end();
    const send = (event) =>
      res.write("data: " + JSON.stringify(event) + "\n\n");
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const step of await plan.answer(body)) {
      const id = randomUUID();
      // The service gives up, for a reason of its own.
      if (step.fail) {
        send({ type: "response.failed", response: { error: step.fail } });
        return void res.end();
      }
      // A search says what it looked for once it has looked, if at all.
      if (step.search) {
        const item = { id, type: "web_search_call" };
        send({ type: "response.output_item.added", item });
        await step.during;
        if (step.search !== true)
          send({
            type: "response.output_item.done",
            item: {
              ...item,
              status: "completed",
              action: { type: "search", queries: [step.search] },
            },
          });
      }
      // A pace in milliseconds writes the answer word by word.
      for (const delta of step.pace
        ? step.text.match(/\S+\s*/g)
        : step.text
          ? [step.text]
          : []) {
        send({ type: "response.output_text.delta", item_id: id, delta });
        if (step.pace) await new Promise((ok) => setTimeout(ok, step.pace));
      }
      if (step.use) {
        const item = {
          id,
          type: "function_call",
          call_id: "call-" + id,
          namespace: "posse",
          name: step.use,
          arguments: JSON.stringify(step.args ?? {}),
        };
        send({ type: "response.output_item.added", item });
        send({ type: "response.output_item.done", item });
      }
    }
    send({
      type: "response.completed",
      response: { usage: { input_tokens: 12, output_tokens: 3 } },
    });
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    plan,
    env: { TEST_PLAN: "http://127.0.0.1:" + server.address().port },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
const said = (body) => {
  const content = body.input.findLast((x) => x.role === "user").content;
  return typeof content === "string" ? content : content.at(-1).text;
};
const toolNames = (body) =>
  (body.tools ?? []).flatMap((t) =>
    t.type === "namespace" ? t.tools.map((x) => x.name) : t.type,
  );

export async function plans({ page, click, request, path, fixture }) {
  const { plan } = fixture;
  const out = process.env.FLOW_OUT;
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(400);
    await page.screenshot({ path: `.lab/${out}/plans-${name}.png` });
  };
  const until = async (check, what) => {
    for (let i = 0; i < 120; i++) {
      const found = await check();
      if (found) return found;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    assert.fail(what);
  };
  // The next request whose message has these words.
  const heard = (words) =>
    until(
      () => plan.asked.find((b) => said(b).includes(words)),
      "nothing asked: " + words,
    );
  const post = async (route, body, status = 200) => {
    const r = await request(route, body);
    assert.equal(r.status, status, route + " " + JSON.stringify(body));
    return r.json().catch(() => ({}));
  };
  const idle = () =>
    until(
      async () =>
        !(
          await query(
            path,
            "SELECT FROM runs WHERE status IN ('queued','running','coordinating')",
          )
        ).rowCount,
      "still busy",
    );

  // An old, long chat to begin with.
  await query(
    path,
    `WITH old AS (INSERT INTO runs(id,conversation,prompt,status,engine,model,created)
       SELECT gen_random_uuid(),'main',CASE n WHEN 60 THEN 'The locker code is 4417' ELSE 'Old question '||n END,'done','codex','m',now()-n*interval '1 day' FROM generate_series(1,60) n RETURNING id,prompt,created)
     INSERT INTO events(run,kind,value)
       SELECT id,kind,CASE kind WHEN 'user' THEN prompt WHEN 'done' THEN 'completed'
         ELSE CASE WHEN prompt LIKE 'The locker%' THEN 'Noted.' ELSE repeat('Old answer. ',150) END END
       FROM old,unnest(ARRAY['user','text','done']) WITH ORDINALITY k(kind,at) ORDER BY created,at`,
  );
  await page.reload();
  await page.getByText("Old question 1", { exact: true }).waitFor();

  // What was added for a bot stays when it moves to a plan.
  const main = await bot(request, "main");
  await post("/integrations?conversation=main", {
    action: "install",
    provider: "clock",
    generation: main.generation,
  });
  await click("Review model and connection");
  const menu = page.getByRole("dialog", { name: "Choose a model" });
  await menu.getByRole("tab", { name: "ChatGPT" }).click();
  await menu.getByText("Sent to OpenAI").waitFor();
  await menu.getByRole("option", { name: "GPT-6.2 Sol" }).waitFor();
  await shot("menu");
  await menu.getByRole("option", { name: "GPT-6.2 Sol" }).click();
  // It can think longer, so the menu stays to ask. The model's own choice is
  // marked, and nothing is sent until someone picks another.
  const thinking = menu.getByRole("radiogroup", { name: "Thinking" });
  await thinking.waitFor();
  assert.equal(
    await thinking.getByRole("radio", { checked: true }).innerText(),
    "Medium\nDefault",
  );
  await shot("thinking");
  await thinking.getByRole("radio", { name: "High" }).click();
  await menu.waitFor({ state: "hidden" });
  await page.locator(".model-chip", { hasText: "High" }).waitFor();
  await page.reload();
  await page.locator(".model-chip", { hasText: "High" }).waitFor();
  await shot("chip");
  // Cyber access shows up only because this account has it.
  await click("Review model and connection");
  const cyber = menu.getByRole("radiogroup", { name: "Cyber access" });
  await cyber.getByRole("radio", { name: "Standard", checked: true }).waitFor();
  await cyber.getByRole("radio", { name: "Daybreak Blue" }).click();
  await menu.waitFor({ state: "hidden" });
  await click("Review model and connection");
  await cyber
    .getByRole("radio", { name: "Daybreak Blue", checked: true })
    .waitFor();
  await shot("cyber");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  // The same choice on a page, for windows without room for a menu.
  await click("Bot settings");
  await page.locator('[data-page="Model"]').click();
  const page2 = page.getByRole("dialog", { name: "Model", exact: true });
  await page2.getByRole("radio", { name: "High", checked: true }).waitFor();
  await shot("page");
  await page.setViewportSize({ width: 390, height: 740 });
  await shot("phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await click("Close");
  assert.equal(
    (
      await request("/preferences?conversation=main", {
        op: "effort",
        value: "Very; hard",
        remote: "gpt-6.2-sol",
      })
    ).status,
    400,
  );
  const scout = await bot(request, "scout");
  await post("/connection?conversation=scout", {
    connection: "chatgpt",
    remote: "gpt-6.2-sol",
    generation: scout.generation,
  });
  await until(
    async () => (await bot(request, "main")).auth === "chatgpt",
    "not connected",
  );
  const { items } = await post("/integrations?conversation=main", {
    action: "list",
  });
  assert.ok(items[0].enabled, "library tools stay on");
  console.log("Two bots moved to a plan and kept their library tools");

  // Searching, a library tool and an answer with a source, in one reply.
  let release;
  const held = new Promise((ok) => (release = ok));
  plan.answer = async (body) => {
    if (body.input.some((x) => x.type === "function_call_output")) {
      await held;
      return [
        {
          text: "It’s noon, and [the paper](https://example.com/news) agrees.",
        },
      ];
    }
    return [
      { search: "world news today" },
      { search: true },
      { use: toolNames(body).find((n) => /clock/i.test(n)) },
    ];
  };
  await page.locator(".composer").getByText("GPT-6.2 Sol").waitFor();
  const field = page.getByLabel("Message Chief of Staff");
  await field.fill("What’s going on in the world right now?");
  await click("Send");
  await page
    .locator(".log, main")
    .first()
    .getByText(/^Checking Clock/)
    .last()
    .waitFor();
  await shot("looking");
  // A second message waits its turn.
  await field.fill("And tomorrow?");
  await page.getByRole("button", { name: "Queue reply" }).click();
  release();
  const link = page.locator(".turn a.url", { hasText: "the paper" });
  await link.waitFor();
  assert.equal(await link.getAttribute("href"), "https://example.com/news");
  const first = await heard("going on in the world");
  assert.deepEqual(first.reasoning, { effort: "high" });
  assert.deepEqual(first.access_programs, { cyber: "daybreak_blue" });
  assert.deepEqual(toolNames(first), [
    "web_search",
    "Clock_current_time",
    "SHOW_EMAIL_DRAFT",
    "earlier_in_this_chat",
    "propose_schedule",
    "pass_to_bot",
  ]);
  assert.match(first.instructions, /You are Chief of Staff/);
  assert.match(
    first.instructions,
    /bot in Posse.*answer with GPT-6\.2 Sol by OpenAI/,
  );
  // The chat shows where the new model took over, once.
  const switched = page.locator(".turn .switched");
  assert.deepEqual(await switched.allInnerTexts(), ["Now on GPT-6.2 Sol"]);
  assert.match(
    first.instructions,
    new RegExp(String(new Date().getFullYear())),
  );
  await shot("answer");
  // The message that waited can get the same answer.
  const reply = page.locator(".response", { hasText: "the paper" }).first();
  await reply.hover();
  await reply.getByRole("button", { name: "More reply actions" }).click();
  await page.getByRole("menuitem", { name: "Reply details" }).click();
  const kept = page.locator(".answer-info:popover-open");
  assert.deepEqual(
    await kept
      .locator(".step")
      .evaluateAll((all) =>
        all.map((step) => step.innerText.replaceAll(/\s+/g, " ").trim()),
      ),
    [
      "Searched the web world news today",
      "Searched the web",
      "Current time Clock",
    ],
  );
  await kept.getByText("GPT-6.2 Sol").waitFor();
  await shot("answer-details");
  await page.keyboard.press("Escape");
  plan.answer = () => [{ text: "Fine." }];
  await heard("And tomorrow?");
  await idle();
  console.log("Search, a library tool, a link and a queued reply worked");

  // Files and pictures, sent without a word.
  const png = await page.locator(".roster").screenshot();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    (async () => {
      await click("Add");
      await click("Attach files");
    })(),
  ]);
  const report = "Quarterly numbers. " + "All good. ".repeat(1500);
  await chooser.setFiles([
    { name: "report.txt", mimeType: "text/plain", buffer: Buffer.from(report) },
    { name: "photo.png", mimeType: "image/png", buffer: png },
  ]);
  await page.locator(".file-preview").nth(1).waitFor({ timeout: 60000 });
  // A preview that doesn't load still counts as shown, so check the picture.
  const drawn = (where) =>
    until(
      () =>
        page
          .locator(where)
          .last()
          .evaluate((img) => img.complete && img.naturalWidth > 0),
      "no picture in " + where,
    );
  await drawn(".file-preview img");
  await shot("attached");
  await click("Send");
  const withFiles = await heard("Here’s report.txt and photo.png");
  const parts = withFiles.input.at(-1).content;
  assert.equal(parts[0].type, "input_image");
  assert.match(parts[0].image_url, /^data:image\/(png|jpeg);base64,/);
  assert.ok(said(withFiles).includes(report.trim()), "the whole file goes");
  await page.locator(".sent-files img").waitFor();
  await drawn(".sent-files img");
  // The picture arrives after the message and makes it taller.
  const followed = () =>
    page
      .locator(".sent-files")
      .last()
      .evaluate(async (el) => {
        await new Promise((ok) => setTimeout(ok, 300));
        let box = el.parentElement;
        while (box.scrollHeight <= box.clientHeight + 40)
          box = box.parentElement;
        return box.scrollHeight - box.scrollTop - box.clientHeight < 4;
      });
  await until(followed, "the chat stays at the newest message");
  // Shrinking and growing at once moves the pane too, but nobody scrolled.
  await page
    .locator(".turn")
    .last()
    .evaluate(async (turn) => {
      const frames = () =>
        new Promise((ok) =>
          requestAnimationFrame(() => requestAnimationFrame(ok)),
        );
      let box = turn.parentElement;
      while (box.scrollHeight <= box.clientHeight + 40) box = box.parentElement;
      turn.style.minHeight = "900px";
      await frames();
      // Between two frames, so the pane hears of the move before the new size.
      await new Promise((ok) => setTimeout(ok));
      turn.style.minHeight = "";
      void box.scrollTop;
      turn.style.minHeight = "1200px";
      await frames();
    });
  assert.ok(await followed(), "a reflow is not the reader scrolling");
  await page
    .locator(".turn")
    .last()
    .evaluate((turn) => {
      turn.style.minHeight = "";
    });
  await until(followed, "the chat stays at the newest message");
  assert.equal(await page.locator(".file-preview").count(), 0);
  await idle();
  await shot("sent");
  console.log("A long file and a picture reached the model");

  // Far more than six exchanges, and a way to find what no longer fits.
  let found;
  plan.answer = (body) => {
    const result = body.input.find((x) => x.type === "function_call_output");
    if (result) found = result.output;
    return result
      ? [{ text: "It’s 4417." }]
      : [{ use: "earlier_in_this_chat", args: { words: "locker code" } }];
  };
  await field.fill("What was that number I told you?");
  await click("Send");
  const long = await heard("What was that number");
  const earlier = long.input.filter((x) => x.role === "user").length;
  assert.ok(
    earlier > 20 && earlier < 45,
    "about 60,000 characters: " + earlier,
  );
  assert.ok(!JSON.stringify(long.input).includes("4417"));
  await page.locator(".turn").getByText("It’s 4417.").waitFor();
  assert.match(found, /locker code is 4417/);
  await idle();
  plan.answer = () => [{ text: "Fine." }];
  console.log("A long chat went along, and older messages could be found");

  // A new bot writes its own hello, with nothing to act with, and knows later
  // what it asked.
  const meet = async (name) => {
    const { id } = await post(
      "/bots",
      { op: "create", name, avatar: 7, category: "My bots" },
      201,
    );
    await post(
      "/bots?conversation=" + id,
      { op: "hello", person: "Alex" },
      202,
    );
    return id;
  };
  plan.answer = (body) => [
    {
      text: said(body).includes("Say hello to Alex")
        ? "Alex! Gardener here. What needs planting?"
        : "Fine.",
    },
  ];
  const gardener = await meet("Gardener");
  const opened = await heard("Say hello to Alex");
  assert.match(opened.instructions, /You are Gardener/);
  assert.match(opened.instructions, /you speak first/);
  assert.deepEqual(toolNames(opened), []);
  assert.equal(opened.input.length, 1, "no other chat goes along");
  await idle();
  await post(
    "/send?conversation=" + gardener,
    { id: randomUUID(), text: "Tomatoes, mostly." },
    202,
  );
  const answered = JSON.stringify((await heard("Tomatoes, mostly.")).input);
  assert.match(answered, /What needs planting\?.*Tomatoes, mostly/);
  await idle();
  // Its model can't be reached, so a plain line stands in for an error.
  plan.out = true;
  const quiet = await meet("Quiet");
  await idle();
  plan.out = false;
  assert.deepEqual(
    (
      await query(
        path,
        "SELECT status,string_agg(value,'' ORDER BY seq) AS text FROM runs JOIN events ON run=id WHERE conversation=$1 AND kind='text' GROUP BY status",
        [quiet],
      )
    ).map(({ status, text }) => ({ status, text })),
    [{ status: "done", text: "Hi! What would you like help with?" }],
  );
  plan.answer = () => [{ text: "Fine." }];
  console.log("A new bot wrote its own hello and remembered it");

  // Everything else a bot does by itself.
  const wall = new Date(Date.now() + 864e5).toISOString().slice(0, 16);
  const routine = randomUUID();
  await post("/routines?conversation=main", {
    op: "save",
    id: routine,
    name: "News",
    prompt: "Tell me the news of the day",
    zone: "UTC",
    wall,
    daily: true,
    enabled: true,
  });
  await query(
    path,
    "UPDATE routines SET due=now()-interval '1 minute' WHERE id=$1",
    [routine],
  );
  const scheduled = await heard("Tell me the news of the day");
  assert.ok(toolNames(scheduled).includes("web_search"));
  await idle();
  await post(
    "/automation?conversation=main",
    {
      op: "team",
      id: randomUUID(),
      goal: "Plan the trip",
      steps: [
        { bot: "scout", text: "Compare three hotels", after: [] },
        { bot: "scout", text: "Compare three trains", after: [] },
      ],
    },
    202,
  );
  const step = await heard("Compare three hotels");
  assert.match(step.instructions, /AI Scout/);
  assert.ok(!step.input[1], "no private chat goes to a team");
  assert.ok(!toolNames(step).includes("earlier_in_this_chat"));
  await heard("Combine the team's results");
  await idle();
  const room = await post(
    "/rooms",
    {
      op: "create",
      name: "Trip",
      members: [
        { id: "main", role: "" },
        { id: "scout", role: "Critic" },
      ],
    },
    201,
  );
  await post(
    "/rooms",
    {
      op: "ask",
      room: room.id,
      id: randomUUID(),
      after: null,
      text: "Beach or city?",
    },
    202,
  );
  await until(
    () =>
      plan.asked.filter((b) => said(b).includes("Beach or city?")).length === 2,
    "both answer in a group",
  );
  await idle();
  const [{ id: anchor }] = await query(
    path,
    "SELECT id FROM runs WHERE conversation='main' AND prompt LIKE 'What was that number%'",
  );
  const now = await bot(request, "main");
  await post(
    "/threads?conversation=main",
    {
      op: "start",
      id: randomUUID(),
      thread: randomUUID(),
      anchor,
      review: true,
      text: "Is it right?",
      generation: now.generation,
      revision: now.identity_revision,
    },
    202,
  );
  const second = await heard("Independently review the preceding answer");
  assert.ok(JSON.stringify(second.input).includes("4417"));
  assert.equal(second.model, "gpt-6.2-sol");
  await idle();
  console.log("A schedule, a team, a group and a second look ran on the plan");

  // On a call the plan does the talking, and looks things up on the side.
  const call = randomUUID();
  const phone = (op, input = {}, status = 200) =>
    post("/calls?conversation=main", { op, call, ...input }, status);
  await phone("start", {}, 201);
  plan.answer = (body) =>
    JSON.stringify(body.input).includes("Your voice call with them is over")
      ? [{ text: "We talked about your train to Rome." }]
      : JSON.stringify(body.input).includes("read out to them on the call")
        ? [
            {
              text: "The train leaves at **9:40** ([rail](https://example.com)).",
            },
          ]
        : said(body).includes("train")
          ? [{ text: "Sure. LOOKUP: When does the next train to Rome leave?" }]
          : [{ text: "Doing well, thanks." }];
  assert.equal(
    (await phone("say", { text: "Hey, how are you today?" })).text,
    "Doing well, thanks.",
  );
  const talk = plan.asked.at(-1);
  assert.deepEqual(talk.reasoning, { effort: "low" });
  assert.equal(talk.tools, undefined);
  assert.match(
    (await phone("say", { text: "I wonder about that train" })).text,
    /^Sure\./,
  );
  const news = await until(async () => {
    const r = await phone("news");
    return r.text && r;
  }, "no answer came back");
  assert.equal(news.text, "The train leaves at 9:40.");
  const looked = await heard("When does the next train to Rome leave?");
  assert.ok(toolNames(looked).includes("web_search"));
  assert.match(JSON.stringify(looked.input), /read out to them on the call/);
  // It is an ordinary reply in the bot’s own chat.
  await phone("end");
  await until(
    async () =>
      (await query(path, "SELECT FROM calls WHERE id=$1 AND reviewed", [call]))
        .rowCount,
    "the call was never reviewed",
  );
  await heard("Go over our call");
  await idle();
  console.log("A call talked through the plan and looked something up");

  // A key is billed, so nothing runs on it by itself.
  await query(
    path,
    "UPDATE bots SET auth='api-key' FROM conversations c WHERE c.bot=bots.id AND c.id='scout'",
  );
  await post(
    "/rooms",
    {
      op: "create",
      name: "Paid",
      members: [
        { id: "main", role: "" },
        { id: "scout", role: "" },
      ],
    },
    400,
  );
}
