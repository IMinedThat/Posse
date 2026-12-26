import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bot, query } from "./engine.mjs";

// What a call asks of the controller, without a microphone or a window.
export async function callWork({ request, path }) {
  const line = (call, who = "main") => {
    const post = (op, input = {}) =>
      request("/calls?conversation=" + who, { op, call, ...input });
    const read = async (op, input) => {
      const result = await post(op, input);
      assert.equal(result.status, 200, op);
      return result.json();
    };
    return {
      post,
      state: () => read("state"),
      say: (text, chat) => read("say", { text, chat }),
      // Waits for work to finish, then hears about it.
      async news() {
        for (let i = 0; i < 80; i++) {
          const found = await read("news");
          if (found.text) return found;
          await new Promise((ok) => setTimeout(ok, 500));
        }
        assert.fail("the work never finished");
      },
      words: async () => (await read("read")).lines.map((l) => l.value),
    };
  };
  const begin = async (who) => {
    const id = randomUUID();
    const call = line(id, who);
    assert.equal((await call.post("start")).status, 201);
    return Object.assign(call, { id });
  };
  const chat = (who = "main") =>
    query(
      path,
      "SELECT run,kind,value FROM events JOIN runs ON runs.id=run WHERE conversation=$1 AND side_id IS NULL ORDER BY seq",
      [who],
    );
  // The line in the chat, once the bot has reviewed the call.
  const card = async (id, who) => {
    for (let i = 0; i < 60; i++) {
      const events = await chat(who);
      const found = events.findLast(
        (e) => e.kind === "call" && JSON.parse(e.value).id === id,
      );
      if (found && events.some((e) => e.run === found.run && e.kind === "done"))
        return {
          ...JSON.parse(found.value),
          note: events
            .filter((e) => e.run === found.run && e.kind === "text")
            .map((e) => e.value)
            .join(""),
        };
      await new Promise((ok) => setTimeout(ok, 250));
    }
    assert.fail("Call review timed out: " + id);
  };
  const inbox = async () =>
    (
      await query(
        path,
        "SELECT count(*)::int AS n FROM runs WHERE conversation='scout' AND side_id IS NULL AND seen_status IS DISTINCT FROM status",
      )
    )[0].n;

  // A call that says nothing leaves nothing, and only one runs at a time.
  const empty = await begin();
  const next = await begin();
  assert.equal((await empty.post("state")).status, 410);
  assert.equal((await empty.post("read")).status, 404);
  assert.equal((await line(next.id, "scout").post("state")).status, 410);
  assert.equal((await line(next.id, "scout").post("read")).status, 404);
  assert.equal(
    (await request("/threads?conversation=main", { op: "delete", id: next.id }))
      .status >= 400,
    true,
  );

  // A yes only counts for a question that was heard.
  const asked = await next.say("Remind me to stretch every day at 9 a.m.");
  assert.match(asked.text, /Every day at 9:00 AM, stretch/);
  assert.equal(
    (await next.post("cut", { line: asked.line, heard: "" })).status,
    200,
  );
  await next.say("Yes.");
  const routines = async () =>
    (
      await (
        await request("/routines?conversation=main", { op: "list" })
      ).json()
    ).routines;
  assert.equal((await routines()).length, 0);
  // A changed time is read back again before anything is saved.
  await next.say("Remind me to stretch every day at 9 a.m.");
  assert.match((await next.say("Make it ten.")).text, /10:00/);
  assert.equal((await routines()).length, 0);
  assert.match((await next.say("Yes.")).text, /^Done/);
  assert.equal((await routines())[0].prompt, "stretch");
  // Something it can't place is asked again, never guessed.
  await next.say("Remind me in ten minutes to check the oven.");
  assert.match(
    (await next.say("Make it a bit past noon.")).text,
    /didn’t get that.*check the oven/,
  );
  // A yes to something else doesn't count.
  await next.say("What is the capital of Italy?");
  await next.say("Yes.");
  assert.equal((await routines()).length, 1);
  // Talked over halfway: the record keeps what was heard.
  const long = await next.say("What is a compass?");
  await next.post("cut", { line: long.line, heard: long.text.slice(0, 9) });
  assert((await next.words()).includes(long.text.slice(0, 9).trim() + " …"));
  // Remembering is confirmed first.
  assert.match(
    (await next.say("Remember that my sister is vegetarian.")).text,
    /^Should I remember this: my sister is vegetarian/,
  );
  await next.say("Yes, please.");
  const { facts } = await (
    await request("/preferences?conversation=main", { op: "list" })
  ).json();
  assert(facts.some((f) => /vegetarian/.test(f.note)));
  // Nothing is made up about work, live facts or the outside world.
  assert.match(
    (await next.say("Is my report ready?")).text,
    /haven’t given me/,
  );
  assert.match((await next.say("Will it rain tomorrow?")).text, /can’t see/);
  assert.match((await next.say("Call my mom.")).text, /can’t do that one/);
  // Two jobs in a row, while a typed message waits its turn.
  await next.say("Write a haiku about rain. Keep it short.");
  await next.say("Write a short text to my neighbor about the noise.");
  assert.match((await next.say("Any update?")).text, /still working on/);
  const working = async () =>
    (await next.state()).jobs.some((j) => j.state === "working");
  for (let i = 0; !(await working()); i++) {
    assert(i < 20, "No working call job");
    await new Promise((ok) => setTimeout(ok, 100));
  }
  const { generation, identity_revision } = await bot(request, "main");
  const typed = randomUUID();
  assert.equal(
    (
      await request("/send?conversation=main", {
        id: typed,
        text: "Say hello.",
        generation,
        identityRevision: identity_revision,
      })
    ).status,
    202,
  );
  assert.equal(
    (await query(path, "SELECT FROM followups WHERE id=$1", [typed])).rowCount,
    1,
    "The typed message should be queued behind the call",
  );
  const first = await next.news();
  // News that got talked over before it began is told again.
  await next.post("cut", { line: first.line, heard: "", job: first.job });
  assert.equal((await next.news()).job, first.job);
  assert.notEqual((await next.news()).job, first.job);
  const talk = (await chat()).filter((e) => e.kind === "user");
  assert(!talk.some((e) => /compass|vegetarian|update/.test(e.value)));
  // Left with a question open and something never done.
  await next.say("Remind me to water the plants every day at 6 p.m.");
  assert.equal((await next.post("end")).status, 200);
  assert.equal((await next.post("say", { text: "Hello?" })).status, 410);
  const done = await card(next.id);
  assert.match(done.note, /didn’t say yes to this reminder.*water the plants/s);
  assert.match(done.title, /haiku/i);
  assert.equal((await routines()).length, 1);
  for (let i = 0; ; i++) {
    const events = (await chat()).filter((e) => e.run === typed);
    if (events.some((e) => e.kind === "done")) {
      assert(events.some((e) => e.kind === "text"));
      break;
    }
    assert(i < 40, "Typed reply did not complete: " + typed);
    await new Promise((ok) => setTimeout(ok, 500));
  }

  // What was asked for in the chat afterwards is there, and so is an answer
  // to a question someone hung up on.
  const wish = await begin("scout");
  assert.match(
    (await wish.say("After this call, say hello in the chat.")).text,
    /once we hang up/,
  );
  await wish.say("When you're done reviewing, tell me a short joke.");
  await wish.post("end");
  const { note: said } = await card(wish.id, "scout");
  assert.match(said, /^Hello\.\n\n\S/);
  assert.equal(await inbox(), 1, "a message is worth a look");
  await query(
    path,
    "UPDATE runs SET seen_status=status WHERE conversation='scout'",
  );
  console.log("Wrote after a call:", said);

  // A finished call with nothing owed has no note and no unread mark.
  const plain = await begin("scout");
  await plain.say("What is the capital of France?");
  assert.deepEqual(await plain.say("Thanks, bye."), {
    text: "Bye!",
    end: true,
    line: (await plain.state()).lines.at(-1).seq,
  });
  await plain.post("end");
  assert.equal((await card(plain.id, "scout")).note, "");
  assert.equal(await inbox(), 0);

  // Work for a connected provider starts right away, and only what was asked
  // for goes along. Test workspaces stop short of the provider itself.
  await query(
    path,
    "UPDATE bots SET auth='chatgpt',remote_model='gpt-test' FROM conversations c WHERE c.bot=bots.id AND c.id='scout'",
  );
  const cloud = await begin("scout");
  assert.doesNotMatch(
    (await cloud.say("Write a short poem about the sea.")).text,
    /OK|gpt-test/,
  );
  const sent = () =>
    query(
      path,
      "SELECT prompt,model,restricted FROM runs WHERE conversation='scout' AND auth='chatgpt'",
    );
  for (let i = 0; i < 100 && !(await sent()).length; i++)
    await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(
    [...(await sent())],
    [
      {
        prompt: "Write a short poem about the sea.",
        model: "gpt-test",
        // The bot does it in its own chat.
        restricted: false,
      },
    ],
  );
  for (
    let i = 0;
    i < 100 && (await cloud.state()).jobs[0].state !== "failed";
    i++
  )
    await new Promise((ok) => setTimeout(ok, 100));
  assert.equal((await cloud.state()).jobs[0].state, "failed");
  await cloud.post("end");

  // Clearing the chat takes its calls with it, even one still going.
  const open = await begin("scout");
  await open.say("What is the capital of Spain?");
  const scout = await bot(request, "scout");
  assert.equal(
    (
      await request("/clear?conversation=scout", {
        id: (await chat("scout")).at(-1).run,
        generation: scout.generation,
      })
    ).status,
    200,
  );
  assert.equal((await open.post("state")).status, 410);
  const left = await query(
    path,
    "SELECT count(*)::int AS n FROM calls WHERE conversation='scout'",
  );
  assert.equal(left[0].n, 0);
  console.log("Passed work, promises and the review of a call");
}
