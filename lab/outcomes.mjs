import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { database } from "./design-fixture.mjs";
import { bot, query } from "./engine.mjs";

// Bots, apps and answers are invented, and everything runs on this computer.
async function prepare({ page, request, path, fixture }) {
  const { plan } = fixture;
  const out = process.env.FLOW_OUT;
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: `.lab/${out}/outcomes-${name}.png` });
  };
  const until = async (check, what) => {
    for (let i = 0; i < 150; i++) {
      const found = await check();
      if (found) return found;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    assert.fail(what);
  };
  const post = async (route, body, status = 200) => {
    const r = await request(route, body);
    const text = await r.text();
    assert.equal(r.status, status, route + " " + text);
    return text ? JSON.parse(text) : {};
  };

  // Stands in for the Mac's side of the window, so a check can read what a
  // notification would say. Nothing shows up on anyone's screen. It also notes
  // what each face in the list does, because a smile is over quickly.
  await page.addInitScript(() => {
    localStorage.alerts = "on";
    document.hasFocus = () => false;
    window.told = [];
    window.faces = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        if (command === "alert") window.told.push(args.text);
        return command === "alerts" ? "on" : undefined;
      },
    };
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const row = target.closest?.(".row")?.title;
        const { gesture, mood } = target.dataset;
        if (row && (gesture || mood))
          window.faces.push([row, gesture || mood].join(" "));
      }
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-gesture", "data-mood"],
    });
  });
  const told = () => page.evaluate(() => window.told);
  const faces = () => page.evaluate(() => window.faces);

  // Each message gets the answer that was prepared for its words.
  const answers = new Map();
  plan.answer = async (body) => {
    const words = JSON.stringify(body.input.findLast((x) => x.role === "user"));
    for (const [key, answer] of answers)
      if (words.includes(key)) return answer(body);
    return [{ text: "Fine." }];
  };
  const make = async (name) => {
    const { id } = await post(
      "/bots",
      { op: "create", name, avatar: 7, category: "My bots" },
      201,
    );
    const { generation, auth } = await bot(request, id);
    if (auth !== "chatgpt")
      await post("/connection?conversation=" + id, {
        connection: "chatgpt",
        remote: "gpt-6.2-sol",
        generation,
      });
    return id;
  };
  const kinds = async (run) =>
    (
      await query(path, "SELECT kind FROM events WHERE run=$1 ORDER BY seq", [
        run,
      ])
    ).map((e) => e.kind);
  const say = async (to, text) => {
    const id = randomUUID();
    const { generation } = await bot(request, to);
    await post("/send?conversation=" + to, { id, text, generation }, 202);
    return id;
  };
  const ending = async (run) => {
    const [r] = await query(
      path,
      "SELECT status,reason FROM runs WHERE id=$1",
      [run],
    );
    return [r.status, r.reason];
  };
  const row = (name) => page.locator(`.row[title="${name}"]`);
  const busy = (name) =>
    row(name).locator('.signal[data-signal="working"]').waitFor();

  const [ada, ben, cleo] = [
    await make("Ada"),
    await make("Ben"),
    await make("Cleo"),
  ];
  await page.reload();
  await row("Cleo").waitFor();
  await page.locator(".chief").click();
  return {
    ada,
    ben,
    cleo,
    answers,
    shot,
    until,
    post,
    make,
    say,
    row,
    busy,
    told,
    faces,
    ending,
    kinds,
  };
}

// What people learn about work in a chat that isn't open: that it finished,
// failed or was stopped.
export async function outcomes(live) {
  const { page, path } = live;
  const {
    ada,
    ben,
    cleo,
    answers,
    shot,
    until,
    post,
    say,
    row,
    busy,
    told,
    faces,
    ending,
  } = await prepare(live);

  // Three replies at once, in chats nobody has open. One finishes, one fails
  // and one is stopped.
  const go = Promise.withResolvers();
  const held = (step) => async () => (await go.promise, [step]);
  answers.set("First for Ada", held({ text: "The list is ready." }));
  answers.set("First for Ben", held({ fail: { code: "server_error" } }));
  answers.set("First for Cleo", held({ text: "Never said." }));
  await say(ada, "First for Ada");
  await say(ben, "First for Ben");
  const stopped = await say(cleo, "First for Cleo");
  for (const name of ["Ada", "Ben", "Cleo"]) await busy(name);
  assert.deepEqual(await told(), []);
  await post("/cancelled?conversation=" + cleo, { id: stopped });
  go.resolve();
  await row("Ada").locator('.signal[data-signal="done"]').waitFor();
  await row("Ben").getByText("Service didn’t answer").waitFor();
  await until(
    async () => !(await row("Cleo").locator(".signal").count()),
    "a stopped reply is still going",
  );
  await shot("closed-chats");
  assert.deepEqual((await told()).toSorted(), [
    "Ada replied",
    "Ben couldn’t finish",
  ]);
  const seen = await faces();
  assert.ok(seen.includes("Ada cheer"), "a finished reply is a success");
  assert.ok(seen.includes("Ben stuck"), "a failed one looks stuck");
  assert.ok(!seen.includes("Ben cheer"));
  // The service may be back in a moment. Nobody has to do anything about it.
  assert.equal(await row("Ben").locator(".signal").count(), 0);
  assert.ok(!seen.some((x) => /^Cleo (cheer|stuck)/.test(x)), "a stop is calm");
  console.log("Closed chats told a reply, a failure and a stop apart");

  // A stop that comes while a reply is still being prepared counts too. Nothing
  // is asked of the plan anymore, and the next message is answered at once.
  const asked = [];
  for (const words of ["Early for Cleo", "Next for Cleo"])
    answers.set(words, () => (asked.push(words), [{ text: "Here it is." }]));
  const db = await database(path);
  await db.query("BEGIN");
  await db.query("LOCK TABLE uploads IN ACCESS EXCLUSIVE MODE");
  let early;
  try {
    early = await say(cleo, "Early for Cleo");
    await until(
      async () => (await ending(early))[0] === "running",
      "the reply was never prepared",
    );
    await post("/cancelled?conversation=" + cleo, { id: early });
  } finally {
    await db.query("COMMIT");
    await db.end();
  }
  const next = await say(cleo, "Next for Cleo");
  await until(
    async () => (await ending(next))[0] === "done",
    "a stopped reply held up the next one",
  );
  assert.deepEqual(await ending(early), ["cancelled", "stopped"]);
  assert.deepEqual(asked, ["Next for Cleo"]);
  await until(async () => (await told()).length === 3, "no news of the reply");
  await row("Cleo").click();
  await page.locator(".chief").click();
  console.log("A stop during preparation asked nothing of the plan");

  // Nobody has read Ada's answer yet. Her next reply fails, which is news once.
  answers.set("Second for Ada", () => [{ fail: { code: "something_new" } }]);
  await say(ada, "Second for Ada");
  await row("Ada").getByText("Couldn’t reply").waitFor();
  await until(async () => (await told()).length === 4, "no news of a failure");
  assert.equal((await told())[3], "Ada couldn’t finish");
  // Looking again, also after a reload, announces nothing twice.
  await page.waitForTimeout(4500);
  assert.equal((await told()).length, 4);
  await page.reload();
  await row("Ada").getByText("Couldn’t reply").waitFor();
  await page.waitForTimeout(4500);
  assert.deepEqual(await told(), []);
  // Opening the chat reads it.
  await row("Ada").click();
  await until(
    async () =>
      !(
        await query(
          path,
          "SELECT FROM runs WHERE conversation=$1 AND seen_status IS DISTINCT FROM status",
          [ada],
        )
      ).rowCount,
    "still unread",
  );
  await page.locator(".chief").click();
  await until(
    async () => !(await row("Ada").getByText("Couldn’t reply").count()),
    "an opened failure stayed on the row",
  );
  console.log("A failure behind an unread reply was announced once");

  // Hold counts until both replies finish. The later success cannot hide an
  // unread failure or turn the pair into a success notification.
  const resume = Promise.withResolvers();
  const heldCounts = async (route) => {
    if (route.request().postDataJSON()?.op === "counts") await resume.promise;
    await route.continue();
  };
  await page.route("**/tasks", heldCounts);
  try {
    const failed = await say(ada, "Second for Ada");
    await until(
      async () => (await ending(failed))[0] === "error",
      "reply didn't fail",
    );
    const ready = await say(ada, "Last for Ada");
    await until(
      async () => (await ending(ready))[0] === "done",
      "reply didn't finish",
    );
    const counts = await post("/tasks", { op: "counts" });
    assert.equal(counts.ended[ada].run, ready);
    assert.ok(
      counts.ended[ada].failure > 0 &&
        counts.ended[ada].failure < counts.ended[ada].seq,
    );
  } finally {
    resume.resolve();
    await page.unroute("**/tasks", heldCounts);
  }
  await row("Ada").getByText("Earlier reply failed").waitFor();
  assert.deepEqual(await told(), ["Ada couldn’t finish"]);
  console.log("An unread failure survived a later success between refreshes");

  // A card alone is quiet even if marked unread. A follow-up has words of its own.
  const call = randomUUID();
  await query(
    path,
    `INSERT INTO runs(id,conversation,prompt,status,restricted,selection)
       VALUES($1,$2,'Voice chat','done',true,'Voice chat')`,
    [call, cleo],
  );
  await query(
    path,
    `INSERT INTO events(run,kind,value) VALUES($1,'user','Voice chat'),($1,'call','{}'),($1,'done','completed')`,
    [call],
  );
  const quiet = (await post("/tasks", { op: "counts" })).ended[cleo];
  assert.equal(quiet.run, call);
  assert.equal(quiet.silent, true);
  await page.waitForTimeout(4500);
  assert.deepEqual(await told(), ["Ada couldn’t finish"]);
  await query(
    path,
    `INSERT INTO events(run,kind,value) VALUES($1,'text','Here is the list.'),($1,'done','completed')`,
    [call],
  );
  const owed = (await post("/tasks", { op: "counts" })).ended[cleo];
  assert.equal(owed.silent, false);
  assert.ok(owed.seq > quiet.seq);
  await until(async () => (await told()).length === 2, "no follow-up alert");
  assert.deepEqual(await told(), ["Ada couldn’t finish", "Cleo replied"]);
  console.log("A call card stayed quiet until a follow-up arrived");
}

// Why a reply ended, in words that point at the right thing.
export async function endings(live) {
  const { page, path, start, stop, crash, fixture } = live;
  const {
    ada,
    ben,
    cleo,
    answers,
    shot,
    until,
    post,
    make,
    say,
    row,
    busy,
    ending,
    kinds,
  } = await prepare(live);

  // Only the person can put a limit right, so that bot asks for attention.
  answers.set("Second for Ben", () => [
    { fail: { code: "subscription_sharing_usage_limit_exceeded" } },
  ]);
  const limited = await say(ben, "Second for Ben");
  await row("Ben").getByText("Reached a limit").waitFor();
  assert.equal(await row("Ben").locator(".signal").innerText(), "!");
  await shot("reached-a-limit");
  assert.deepEqual(await ending(limited), ["error", "limit"]);
  await row("Ben").click();
  await page.getByText("You’ve reached a limit on your ChatGPT plan").waitFor();
  await page.locator(".chief").click();

  // A reply that takes too long says that, in the open chat and in a closed one.
  const reload = async () => {
    await page.reload();
    await row("Cleo").waitFor();
  };
  await stop();
  await start(false, { TEST_REPLY_TIME: "1500" });
  await reload();
  const never = new Promise(() => {});
  answers.set("Too slow", () => never);
  await row("Ada").click();
  const slow = [await say(ada, "Too slow, open"), await say(cleo, "Too slow")];
  const outcome = page.locator("#turn-" + slow[0] + " .outcome");
  await outcome.getByText("This took too long").waitFor();
  assert.doesNotMatch(await outcome.innerText(), /connection|settings/i);
  await outcome.getByRole("button", { name: "Edit and try again" }).waitFor();
  await row("Cleo").getByText("Ran out of time").waitFor();
  assert.equal(await row("Cleo").locator(".signal").count(), 0);
  for (const run of slow)
    assert.deepEqual(await ending(run), ["error", "time"]);
  await shot("ran-out-of-time");
  await stop();
  await start();
  await reload();
  console.log("A reply that ran out of time said so");

  // Quitting cuts a reply off. It isn't a failure of its own, and nothing
  // blames the connection.
  answers.set("Cut off", () => never);
  await row("Ada").click();
  const cut = [await say(ada, "Cut off, open"), await say(cleo, "Cut off")];
  await busy("Cleo");
  await until(
    async () =>
      fixture.plan.asked.filter((body) =>
        JSON.stringify(body.input.at(-1)).includes("Cut off"),
      ).length === 2,
    "the service wasn't asked",
  );
  // The last chat opens again and counts as read, so leave it first.
  await page.locator(".chief").click();
  await stop();
  await start();
  await reload();
  await row("Ada").getByText("Reply interrupted").waitFor();
  await row("Ada").click();
  await page
    .locator("#turn-" + cut[0] + " .outcome")
    .getByText("Posse closed before this was finished.")
    .waitFor();
  await row("Cleo").getByText("Reply interrupted").waitFor();
  assert.equal(await row("Cleo").locator(".signal").count(), 0);
  for (const run of cut) {
    assert.deepEqual(await ending(run), ["interrupted", "restart"]);
    assert.deepEqual(await kinds(run), ["user", "interrupted"]);
  }
  console.log("Quitting cut replies off without calling them failures");

  // A visible greeting survives a restart. Never say hello twice.
  const first = "Hi Alex, this first try stops halfway through its words.";
  const second = "Hi Alex, I’m Dot. What can I take off your list?";
  let tries = 0;
  answers.set("You were just added", () => [
    tries++ ? { text: second } : { text: first, pace: 400 },
  ]);
  const greet = async (id) => {
    await post(
      "/bots?conversation=" + id,
      { op: "hello", person: "Alex" },
      202,
    );
    const runs = await query(
      path,
      "SELECT id FROM runs WHERE conversation=$1",
      [id],
    );
    assert.equal(runs.length, 1);
    return runs[0].id;
  };
  const dot = await make("Dot");
  await row("Dot").click();
  const hello = await greet(dot);
  const spoken = page.locator("#turn-" + hello);
  await spoken.getByText("Hi Alex, this").waitFor();
  await stop();
  await start();
  // The window was open all along.
  await spoken.locator(".outcome").waitFor();
  assert.match(await spoken.innerText(), /Hi Alex, this/);
  assert.equal(await page.locator(".turn").count(), 1);
  assert.equal(tries, 1);
  assert.deepEqual(await ending(hello), ["interrupted", "restart"]);
  await shot("hello-interrupted");
  await reload();
  await row("Dot").click();
  await spoken.getByText("Hi Alex, this").waitFor();
  assert.equal(await page.locator(".turn").count(), 1);

  // Cut off a second time, here by a crash, it gets a plain one.
  answers.set("You were just added", () => (tries++, never));
  const eve = await make("Eve");
  await reload();
  await row("Eve").click();
  const plain = await greet(eve);
  for (const asked of [2, 3]) {
    await until(() => tries === asked, "the hello wasn't tried again");
    await (asked === 2 ? stop() : crash());
    await start();
  }
  await page
    .locator("#turn-" + plain)
    .getByText("Hi! What would you like help with?")
    .waitFor();
  assert.equal(tries, 3);
  assert.equal(await page.locator(".outcome").count(), 0);
  assert.deepEqual(await kinds(plain), ["user", "spoken", "text", "done"]);
  console.log("Only an empty hello was retried, once");
}

// What a bot does on the way stays in its chat, in order, however the reply
// ended. Its row says what kind of step it is on, and no more than that.
export async function steps(live) {
  const { page, path, request, start, stop } = live;
  const { ada, ben, cleo, answers, shot, until, post, say, row, ending } =
    await prepare(live);
  for (const id of [ada, ben, cleo]) {
    const { generation } = await bot(request, id);
    await post("/integrations?conversation=" + id, {
      action: "install",
      provider: "clock",
      generation,
    });
  }
  const turn = (run) => page.locator("#turn-" + run);
  const lines = (run) =>
    page
      .locator("#answer-" + run + ":popover-open .step")
      .evaluateAll((all) =>
        all.map((step) => step.innerText.replaceAll(/\s+/g, " ").trim()),
      );
  // Behind the reply's own menu, or behind the line that takes its place.
  const details = async (run) => {
    const reply = turn(run).locator(".response");
    if (await reply.count()) {
      await reply.hover();
      await reply.getByRole("button", { name: "More reply actions" }).click();
      await page.getByRole("menuitem", { name: "Reply details" }).click();
    } else await turn(run).getByRole("button", { name: "Details" }).click();
  };
  const three = [
    "Searched the web surprise party for Lena",
    "Current time Clock",
    "Looked back in this chat balloons",
  ];

  // Three bots look something up in three ways, in chats nobody has open. Then
  // one finishes, one fails and one is stopped.
  const searched = Promise.withResolvers();
  const go = Promise.withResolvers();
  const work = (last) => async (body) => {
    const used = body.input.filter((x) => x.type === "function_call_output");
    if (!used.length)
      return [
        { search: "surprise party for Lena", during: searched.promise },
        { use: "Clock_current_time" },
      ];
    if (used.length === 1)
      return [{ use: "earlier_in_this_chat", args: { words: "balloons" } }];
    await go.promise;
    return [last];
  };
  answers.set("Plan for Ada", work({ text: "It’s all planned." }));
  answers.set("Plan for Ben", work({ fail: { code: "server_error" } }));
  answers.set("Plan for Cleo", work({ text: "Never said." }));
  const runs = [
    await say(ada, "Plan for Ada"),
    await say(ben, "Plan for Ben"),
    await say(cleo, "Plan for Cleo"),
  ];
  const [finished, broken, stopped] = runs;
  const names = ["Ada", "Ben", "Cleo"];
  // Each row is at most five seconds behind.
  const rows = async (label) => {
    for (const run of runs)
      await until(
        async () =>
          (
            await query(
              path,
              "SELECT FROM events WHERE run=$1 AND kind='tool' AND value LIKE $2",
              [run, label + "%"],
            )
          ).rowCount,
        "not there yet: " + label,
      );
    const began = Date.now();
    for (const name of names) await row(name).getByText(label).waitFor();
    assert.ok(Date.now() - began < 5000, "a row was too far behind");
  };
  await rows("Searching the web");
  await shot("closed-steps");
  searched.resolve();
  await rows("Looking back in this chat");
  for (const name of names)
    assert.doesNotMatch(await row(name).innerText(), /Lena|balloons|party/);
  console.log("Closed chats named the kind of step and nothing more");

  // Hold the next counts until the last observation expires.
  await page.evaluate(() => {
    const original = window.fetch;
    const hold = Promise.withResolvers();
    window.fetch = async (url, options) => {
      if (url === "/tasks" && JSON.parse(options.body).op === "counts")
        await hold.promise;
      return original(url, options);
    };
    window.resumeCounts = () => {
      window.fetch = original;
      hold.resolve();
    };
  });
  try {
    await row("Ada")
      .getByText(/Reconnecting · last seen looking back/)
      .waitFor({ timeout: 6000 });
    await row("Ada").locator(".face[data-still]").first().waitFor();
  } finally {
    await page.evaluate(() => window.resumeCounts());
  }
  await row("Ada")
    .getByText("Looking back in this chat", { exact: true })
    .waitFor();
  // Opening one shows everything so far, in order and within a second.
  const began = Date.now();
  await row("Ada").click();
  await details(finished);
  assert.deepEqual(await lines(finished), three);
  assert.ok(Date.now() - began < 1000, "too slow: " + (Date.now() - began));
  const focus = page.locator('.progress .face[data-mood="reading"]');
  await focus.waitFor();
  assert.equal(await focus.getAttribute("data-still"), null);
  const portrait = row("Ada").locator(".face");
  await portrait.hover();
  await row("Ada")
    .locator('.face[data-mood="reading"]:not([data-still])')
    .waitFor();
  // Inspect the actual eye positions. A running clock alone is insufficient.
  const positions = (target) =>
    target.evaluate(async (face) => {
      const samples = new Set();
      for (let i = 0; i < 12; i++) {
        samples.add(
          face
            .querySelector(".work-eyes rect, mask path[transform]")
            ?.getAttribute("transform"),
        );
        await new Promise((done) => setTimeout(done, 80));
      }
      return samples.size;
    });
  assert.ok(
    (await positions(portrait)) > 3,
    "the working portrait froze on hover",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await row("Ada").locator(".face[data-still]").waitFor();
  assert.equal(
    await positions(portrait),
    1,
    "reduced motion still moved the eyes",
  );
  await page.locator(".progress .face[data-still]").waitFor();
  assert.equal(
    await page
      .locator(".progress")
      .evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(".progress .face:not([data-still])").waitFor();
  await shot("steps-so-far");
  await page.keyboard.press("Escape");
  for (let i = 0; i < 10; i++) {
    const index = (i + 1) % 2;
    await row(names[index]).click();
    const run = runs[index];
    await turn(run).getByText("Looking back in this chat").waitFor();
    assert.equal(await turn(run).locator(".step:visible").count(), 0);
    await details(run);
    assert.deepEqual(await lines(run), three);
    await page.keyboard.press("Escape");
  }
  await row("Cleo").click();
  await turn(stopped).getByText("Looking back in this chat").waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await turn(stopped).getByText("Cancelled", { exact: true }).waitFor();
  go.resolve();
  await until(
    async () => (await ending(broken))[0] === "error",
    "a reply didn't fail",
  );

  // However it ended, everything is still there, and the chat shows none of it.
  // So it is after a reload.
  const endings = [
    ["Ada", finished, "It’s all planned."],
    ["Ben", broken, "Edit and try again"],
    ["Cleo", stopped, "Cancelled"],
  ];
  const read = async () => {
    for (const [name, run, last] of endings) {
      await row(name).click();
      await turn(run).getByText(last, { exact: true }).waitFor();
      assert.doesNotMatch(await turn(run).innerText(), /Search|Clock|Look/);
      await details(run);
      assert.deepEqual(await lines(run), three);
      await shot("steps-" + name.toLowerCase());
      await page.keyboard.press("Escape");
    }
  };
  await read();
  await page.reload();
  await row("Cleo").waitFor();
  await read();
  console.log("Finished, failed and stopped replies kept all their steps");

  // A stop in the middle of a search. It never says that it found something.
  const never = new Promise(() => {});
  answers.set("Halfway", () => [{ search: "somewhere", during: never }]);
  await row("Cleo").click();
  const half = await say(cleo, "Halfway");
  await turn(half).getByText("Searching the web").waitFor();
  const release = Promise.withResolvers();
  await page.route(
    "**/cancelled?**",
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  try {
    await row("Cleo").locator(".face[data-still]").waitFor();
    await page
      .locator(".progress[data-paused]")
      .getByText("Stop requested")
      .waitFor();
    assert.ok(
      await page
        .getByRole("button", { name: "Stop requested", exact: true })
        .isDisabled(),
    );
  } finally {
    release.resolve();
  }
  await turn(half).getByText("Cancelled", { exact: true }).waitFor();
  await details(half);
  assert.deepEqual(await lines(half), ["Search the web The reply ended first"]);
  await page.keyboard.press("Escape");

  // Quitting cuts a reply off. What it had done is there after the restart.
  answers.set("Quit now", async (body) =>
    body.input.some((x) => x.type === "function_call_output")
      ? never
      : [{ use: "Clock_current_time" }],
  );
  const cut = await say(cleo, "Quit now");
  await until(
    async () =>
      (
        await query(
          path,
          "SELECT FROM events WHERE run=$1 AND kind='step' AND value LIKE '%\"done\"%'",
          [cut],
        )
      ).rowCount,
    "the step didn't end",
  );
  await stop();
  await start();
  await page.reload();
  await row("Cleo").click();
  await turn(cut).getByText("Posse closed before this was finished.").waitFor();
  // Nothing was changed, so there is nothing to check.
  assert.deepEqual(await ending(cut), ["interrupted", "restart"]);
  assert.doesNotMatch(await turn(cut).innerText(), /check/i);
  await details(cut);
  assert.deepEqual(await lines(cut), ["Current time Clock"]);
  await shot("steps-after-a-restart");
  console.log("A stop halfway and a restart kept them too");

  // The featured bot stays visible and active even with another chat open.
  const main = await bot(request, "main");
  if (main.auth !== "chatgpt")
    await post("/connection?conversation=main", {
      connection: "chatgpt",
      remote: "gpt-6.2-sol",
      generation: main.generation,
    });
  const hold = Promise.withResolvers();
  answers.set("Check the route", () => [
    { search: "sample route", during: hold.promise },
    { text: "All set." },
  ]);
  const chief = page.locator(".chief");
  await chief.click();
  const check = await say("main", "Check the route");
  try {
    const looking = chief.locator(
      '.face[data-mood="searching"]:not([data-still])',
    );
    await looking.waitFor();
    assert.ok(
      (await positions(looking)) > 3,
      "Chief was still in the open chat",
    );
    await row("Ada").click();
    await page.getByRole("button", { name: "Compact bot list" }).click();
    assert.ok(
      (await positions(looking)) > 3,
      "Chief was still in the folded list",
    );
  } finally {
    hold.resolve();
  }
  await until(
    async () => (await ending(check))[0] === "done",
    "Chief didn't finish",
  );
  await chief.locator(".face[data-busy]").waitFor({ state: "hidden" });
  console.log("Chief moved while selected and in the compact list");

  await chief.click();
  await turn(check).getByText("All set.").waitFor();
  assert.equal(
    await page.locator(".reply-face").count(),
    0,
    "no smile on revisit",
  );
  answers.set("Write a note", () => [
    { text: "Here are the details you asked me to write down.", pace: 130 },
  ]);
  const note = await say("main", "Write a note");
  await turn(note)
    .locator('.reply-face .face[data-mood="writing"] .work-eyes rect')
    .first()
    .waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector(".chief .face[data-cheer]") &&
      document.querySelector(".reply-face[data-done] .face[data-cheer]"),
  );
  await turn(note).locator(".reply-face").waitFor({ state: "detached" });
  assert.ok(await chief.locator(".face[data-cheer]").isVisible());
  console.log("Both faces smiled together and the mini face faded first");
}

// Exercise the real polling endpoint without competing with the page. The
// second pass keeps the first 20 unread runs and adds 11 busy histories.
export async function countsTiming({ page, request, path }) {
  const { database, roster } = await import("./design-fixture.mjs");
  const db = await database(path);
  await page.close();
  try {
    for (const [bots, size] of [
      [["scout"], 20],
      [await roster(request), 200],
    ]) {
      await db.query(
        `WITH added AS (
        INSERT INTO runs(id,conversation,prompt,status)
        SELECT gen_random_uuid(), bot,'test',case when n%10=0 then 'error' else 'done' end
        FROM unnest($1::text[]) bot CROSS JOIN generate_series(1,$2::integer) n RETURNING id,status)
        INSERT INTO events(run,kind,value) SELECT id,kind,'test' FROM added CROSS JOIN LATERAL unnest(ARRAY['user','text',status]) kind`,
        [bots, size],
      );
      await db.query("ANALYZE runs; ANALYZE events");
      const times = [];
      for (let i = 0; i < 35; i++) {
        const start = performance.now();
        const res = await request("/tasks", { op: "counts" });
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.ok(data.updates >= bots.length * size);
        if (i >= 5) times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      console.log({
        added: bots.length * size,
        medianMs: times[14],
        p95Ms: times[28],
      });
    }
  } finally {
    await db.end();
  }
}
