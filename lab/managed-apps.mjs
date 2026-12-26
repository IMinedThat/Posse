import assert from "node:assert/strict";
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { bot, query } from "./engine.mjs";
import { fixture as planFixture } from "./plans.mjs";

// Stands in for Composio and the apps behind it. It runs on this computer, so
// no account, mailbox or allowance is touched.
export async function fixture() {
  const dir = mkdtempSync(tmpdir() + "/apps-");
  const cert = dir + "/cert.pem",
    key = dir + "/key.pem";
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
      ...["-subj", "/CN=backend.composio.dev"],
      ...["-addext", "subjectAltName=DNS:backend.composio.dev"],
      ...["-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  const provider = {
    key: "ak_" + "fixture-".repeat(3),
    // Every connected account and where its sign-in stands.
    accounts: new Map(),
    ran: [],
    // How often Posse asked whose mailbox one is.
    looked: 0,
    sessions: new Map(),
    run: () => ({ ok: true }),
    fail: undefined,
  };
  let made = 0;
  const server = createServer(
    { cert: readFileSync(cert), key: readFileSync(key) },
    async (req, res) => {
      const answer = (body, status = 200) =>
        res
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(body));
      if (req.headers["x-api-key"] !== provider.key) return answer({}, 401);
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const path = req.url.replace("/api/v3.1", "");
      if (provider.fail?.(path)) return req.socket.destroy();
      if (path === "/tool_router/session") {
        const id = "trs_" + ++made;
        provider.sessions.set(id, body);
        return answer({ session_id: id });
      }
      const [, session, op] =
        /^\/tool_router\/session\/(\w+)\/(\w+)$/.exec(path) ?? [];
      if (op === "link") {
        const id = "ca_" + ++made;
        provider.accounts.set(id, {
          status: "INITIATED",
          app: body.toolkit,
          user: provider.sessions.get(session).user_id,
          owner: `sam@${body.toolkit}.test`,
        });
        return answer({
          redirect_url: "https://connect.composio.dev/link/" + id,
          connected_account_id: id,
        });
      }
      if (op === "execute") {
        const account = provider.accounts.get(body.account);
        const allowed = provider.sessions.get(session);
        assert.deepEqual(Object.values(allowed.connected_accounts), [
          [body.account],
        ]);
        assert.equal(allowed.user_id, account.user);
        // Whose mailbox it is. Posse asks by itself, and no bot does.
        const whose = body.tool_slug.endsWith("_GET_PROFILE");
        if (whose) provider.looked++;
        else provider.ran.push(body);
        if (account.status !== "ACTIVE") return answer({}, 400);
        if (whose)
          return account.owner
            ? answer({
                result_type: "completed",
                data: { emailAddress: account.owner },
              })
            : req.socket.destroy();
        const data = await provider.run(body, account);
        return data
          ? answer({ result_type: "completed", data })
          : req.socket.destroy();
      }
      const account = provider.accounts.get(path.split("/").pop());
      if (!account) return answer({}, 404);
      return answer({
        id: path.split("/").pop(),
        toolkit: { slug: account.app },
        status: account.status,
        user_id: account.user,
      });
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const plan = await planFixture();
  return {
    provider,
    plan: plan.plan,
    env: {
      ...plan.env,
      MCP_TEST_PORT: String(server.address().port),
      MCP_TEST_CA: cert,
    },
    close() {
      plan.close();
      server.close();
      server.closeAllConnections();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const offered = (body) =>
  (body.tools ?? []).flatMap((t) => (t.tools ?? []).map((x) => x.name));
export const results = (body) =>
  body.input
    .filter((x) => x.type === "function_call_output")
    .map((x) => x.output);
export const until = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    const found = await check();
    if (found) return found;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  assert.fail(what);
};
// What the checks of connected apps have in common: AI Scout answers with the
// stand-in for a plan and works with the stand-ins for the apps.
export function bench({ page, request, path, fixture, name }) {
  const { provider, plan } = fixture;
  const out = process.env.FLOW_OUT;
  const shot = async (what) => {
    if (!out) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: `.lab/${out}/${name}-${what}.png` });
  };
  const apps = async (op, data = {}, who = "scout", status = 200) => {
    const r = await request("/integrations?conversation=" + who, {
      action: "apps",
      op,
      ...data,
    });
    const text = await r.text();
    assert.equal(r.status, status, op + " " + text);
    assert.ok(!text.includes(provider.key), "the key never comes back");
    assert.ok(!/"ca_\d/.test(text), "provider IDs never come back");
    return JSON.parse(text);
  };
  const newest = () => [...provider.accounts].at(-1);
  const linked = async (label) =>
    (await apps("state")).accounts.find((a) => a.label === label);
  // Signs in to an app, the way it ends when someone finishes in the browser.
  const connect = async (app, label, owner) => {
    await apps("link", { app, label });
    const [, account] = newest();
    if (owner) account.owner = owner;
    account.status = "ACTIVE";
    return until(async () => {
      const account = await linked(label);
      return account?.active && account;
    }, label + " isn’t connected");
  };
  const answers = async () => {
    const { generation } = await bot(request, "scout");
    const joined = await request("/connection?conversation=scout", {
      connection: "chatgpt",
      remote: "gpt-6.2-sol",
      generation,
    });
    assert.equal(joined.status, 200);
  };
  // Sets what AI Scout may do with one account.
  const level = async (to, { id }) => {
    const { generation } = await bot(request, "scout");
    const { grants } = await apps("state");
    const revision = grants.find((g) => g.account === id)?.revision;
    await apps("access", { id, level: to, revision, generation });
  };
  const tool = (slug, { id }) => slug + "_" + id.slice(0, 8);
  // Sends one message to AI Scout. Each step is what the model does next: some
  // words, one of its tools, or a function that decides.
  let turns = 0;
  const ask = async (steps, about = "Question") => {
    const { generation } = await bot(request, "scout");
    const words = about + " " + ++turns;
    const heard = [];
    plan.answer = async (body) => {
      if (!JSON.stringify(body.input).includes(words))
        return [{ text: "Fine." }];
      heard.push(body);
      const step = steps[results(body).length];
      const next = typeof step === "function" ? await step(body) : step;
      return next ? [next].flat() : [{ text: "All done." }];
    };
    const [{ revision } = {}] = await query(
      path,
      "SELECT revision FROM conversations WHERE id='scout'",
    ).catch(() => []);
    const id = crypto.randomUUID();
    const sent = await request("/send?conversation=scout", {
      id,
      text: words,
      generation,
      ...(revision !== undefined && { revision }),
    });
    assert.equal(sent.status, 202, await sent.text());
    const turn = follow(id);
    return {
      ...turn,
      heard,
      // What the model had heard when it was done.
      done: async () => {
        await turn.ended("done");
        return heard.at(-1);
      },
    };
  };
  // One message and everything that came of it.
  const follow = (id) => {
    const ended = (status) =>
      until(async () => {
        const [run] = await query(path, "SELECT * FROM runs WHERE id=$1", [id]);
        return run?.status === status && run;
      }, `${id} isn’t ${status}`);
    const turn = page.locator("#turn-" + id);
    const read = async (part) =>
      (await part.innerText()).replaceAll(/\s+/g, " ").trim();
    // The one line below a reply that didn't go as it should.
    const line = turn.locator(".outcome small");
    const change = turn.locator(".change");
    const list = page.locator("#answer-" + id + ":popover-open .steps");
    return {
      id,
      turn,
      line,
      list,
      change,
      ended,
      said: () => read(line),
      // What the chat said once something was really sent.
      told: () => read(turn.locator(".acknowledged")),
      // Everything the bot said and showed, in order.
      reads: async () =>
        (
          await turn
            .locator(":not(.acknowledged) > .reply, .change")
            .evaluateAll((all) => {
              // What stands in a box is read along, where the box is.
              const words = all.flatMap((part) =>
                [...part.querySelectorAll("input, textarea")].map((box) => {
                  const word = document.createElement("span");
                  word.textContent = " " + box.value + " ";
                  box.before(word);
                  return word;
                }),
              );
              const read = all.map((part) => part.innerText);
              for (const word of words) word.remove();
              return read;
            })
        ).map((part) => part.replaceAll(/\s+/g, " ").trim()),
      // Everything it did is among its details.
      steps: async () => {
        // What belongs to the whole reply is offered at its end.
        const reply = turn.locator(".response:not(.acknowledged)").last();
        await reply.or(turn.locator(".outcome")).first().waitFor();
        if (await reply.count()) {
          await reply.hover();
          await reply
            .getByRole("button", { name: "More reply actions" })
            .click();
          await page.getByRole("menuitem", { name: "Reply details" }).click();
        } else await turn.getByRole("button", { name: "Details" }).click();
        return read(list);
      },
    };
  };
  return {
    shot,
    apps,
    newest,
    linked,
    connect,
    answers,
    level,
    tool,
    ask,
    follow,
  };
}

// Signing in, reading, and changes a bot has to ask about first. Emails have a
// card of their own, see emails.mjs.
export async function managedApps({
  page,
  request,
  path,
  fixture,
  start,
  stop,
}) {
  const { provider, plan } = fixture;
  const { shot, apps, newest, linked, connect, answers, level, tool, ask } =
    bench({ page, request, path, fixture, name: "apps" });
  const dialog = page.getByRole("dialog");
  const press = (name) =>
    dialog.getByRole("button", { name, exact: true }).click();

  // Hold the live stream open but silent while a decision is on screen.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    const hold = Promise.withResolvers();
    window.fetch = async (...args) => {
      const res = await fetch(...args);
      if (new URL(args[0], location.href).pathname !== "/events") return res;
      return new Response(
        res.body.pipeThrough(
          new TransformStream({
            async transform(chunk, output) {
              if (window.holdCard) await hold.promise;
              output.enqueue(chunk);
            },
          }),
        ),
        { headers: res.headers },
      );
    };
    window.releaseCard = () => {
      window.fetch = fetch;
      hold.resolve();
    };
  });
  await page.reload();
  // Connect with a key, close Marketplace, and finish in the browser later.
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  await dialog.getByPlaceholder("Find integrations").fill("gmail");
  await dialog.locator(".connection", { hasText: "Gmail" }).first().click();
  await dialog.getByRole("heading", { name: "Gmail" }).waitFor();
  await dialog.getByText("Use a project key instead").click();
  await dialog.getByPlaceholder("ak_…").fill(provider.key);
  await press("Check and save key");
  await dialog.getByPlaceholder("Work or Personal").fill("Work");
  await press("Connect Gmail");
  await dialog.getByText("Work · Finish in your browser").waitFor();
  await shot("signing-in");
  await press("Close");
  newest()[1].status = "ACTIVE";
  await until(
    async () => (await linked("Work")).active,
    "the sign-in finishes with Marketplace closed",
  );
  const account = await linked("Work");
  const [work] = newest();
  await connect("gmail", "Personal");
  const [personal] = newest();
  console.log("A sign-in finished by itself, also with Marketplace closed");

  // A bot gets one account at one level, and nothing before that.
  await answers();
  const search = {
    use: tool("GMAIL_FETCH_EMAILS", account),
    args: { query: "invoice" },
  };
  const none = await (await ask([])).done();
  assert.ok(!offered(none).some((name) => name.startsWith("GMAIL")));
  // Except for writing an email, which the person sends. See emails.mjs.
  assert.ok(offered(none).includes("SHOW_EMAIL_DRAFT"));
  await level("read", account);
  provider.run = (body, { app }) => ({ app, found: "Invoice 12" });
  const read = await (await ask([search])).done();
  const names = offered(read).filter((name) => name.startsWith("GMAIL"));
  assert.ok(names.includes(search.use));
  // It can write an answer to what it reads. The person sends that one too.
  assert.deepEqual(
    names.filter((name) => /SEND|SHOW|DRAFT|REPLY/.test(name)),
    [tool("GMAIL_SHOW_REPLY_DRAFT", account)],
  );
  assert.ok(!names.some((name) => !name.endsWith(account.id.slice(0, 8))));
  assert.match(results(read)[0], /Invoice 12/);
  assert.equal(provider.ran.at(-1).account, work);
  console.log("One bot reads one account, and only after access was given");

  // The network drops. Reading says so, and nothing is marked as signed out.
  provider.fail = (path) => path.endsWith("/execute");
  const cut = await (await ask([search])).done();
  assert.match(results(cut)[0], /Couldn’t reach Composio/);
  assert.equal((await linked("Work")).active, true);
  provider.fail = undefined;

  // The person looks at another chat while AI Scout wants to post something.
  const slack = await connect("slack", "Team");
  await level("ask", slack);
  const post = {
    use: tool("SLACK_SEND_MESSAGE", slack),
    args: { channel: "C0TEAM", markdown_text: "See you at ten." },
  };
  const posts = () =>
    provider.ran.filter((r) => r.tool_slug === "SLACK_SEND_MESSAGE").length;
  await page.locator(".chief").click();
  let turn = await ask([post, post]);
  const elsewhere = page.locator(".app-review.elsewhere");
  await elsewhere.getByText("AI Scout needs your OK").waitFor();
  await page
    .locator('.row[data-status="review"]', { hasText: "Needs your OK" })
    .waitFor();
  assert.equal(posts(), 0);
  await shot("elsewhere");
  await elsewhere.getByRole("button", { name: "Open chat" }).click();
  // The whole message waits in the chat, with where it goes.
  const card = page.locator(".change:has(.change-answer)");
  const send = card.getByRole("button", { name: "Send", exact: true });
  await send.waitFor();
  assert.equal(
    (await card.innerText()).replaceAll(/\s+/g, " ").trim(),
    "Slack See you at ten. Channel or conversation ID C0TEAM Discard Send",
  );
  assert.equal(await elsewhere.count(), 0);
  // It belongs to the message that asked for it, and all of it is in sight.
  await turn.change.waitFor();
  const inSight = async () => {
    const [question, field] = await Promise.all(
      [card, page.locator(".composer")].map((part) => part.boundingBox()),
    );
    return question.y > 0 && question.y + question.height <= field.y;
  };
  assert.ok(await inSight(), "the question is hidden");
  await shot("asks");
  await page.evaluate(() => {
    window.holdCard = true;
  });
  const stale = card.getByText("Reconnect to check this request.");
  try {
    await stale.waitFor({ timeout: 8000 });
    assert.ok(await send.isDisabled());
    assert.ok(await card.getByRole("button", { name: "Discard" }).isDisabled());
    assert.equal(posts(), 0);
  } finally {
    await page.evaluate(() => window.releaseCard());
  }
  await stale.waitFor({ state: "hidden" });
  await send.click();
  // The model asks for the same message again. It is not sent twice.
  const twice = await turn.done();
  assert.equal(posts(), 1);
  assert.match(results(twice)[1], /Already requested in this turn/);
  await card.waitFor({ state: "hidden" });
  // What is left is one line, which shows the message again.
  const sent = "Slack Message sent · See you at ten.";
  await turn.turn.locator(".reply").waitFor();
  assert.deepEqual(await turn.reads(), [sent, "All done."]);
  await turn.change.getByRole("button").click();
  assert.deepEqual(await turn.reads(), [
    "Slack Message sent See you at ten. Channel or conversation ID C0TEAM",
    "All done.",
  ]);
  await turn.change.getByRole("button").click();
  assert.deepEqual(await turn.reads(), [sent, "All done."]);
  console.log("A question was found from another chat and answered once");

  // What the bot says before it stays above it.
  const unsent = "Slack Message not sent · See you at ten.";
  turn = await ask([[{ text: "Here it is." }, post]]);
  await send.waitFor();
  assert.equal((await turn.reads())[0], "Here it is.");
  await card.getByRole("button", { name: "Discard" }).click();
  assert.match(results(await turn.done())[0], /Not approved/);
  assert.equal(posts(), 1);
  await card.waitFor({ state: "hidden" });
  await turn.turn.getByText("All done.").waitFor();
  assert.deepEqual(await turn.reads(), ["Here it is.", unsent, "All done."]);
  assert.equal(await turn.line.count(), 0);

  // The reply ends while its question is open. A yes after that does nothing.
  const question = async () => {
    const rows = await query(
      path,
      "SELECT value FROM events WHERE kind='step' ORDER BY seq DESC LIMIT 9",
    );
    return rows.map((r) => JSON.parse(r.value).ask).find(Boolean);
  };
  turn = await ask([post]);
  await send.waitFor();
  const closed = await question();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await card.waitFor({ state: "hidden", timeout: 1000 });
  await turn.line.getByText("Cancelled").waitFor();
  assert.equal(await turn.said(), "Cancelled");
  assert.deepEqual(await turn.reads(), [unsent]);
  assert.equal(
    await turn.steps(),
    "Message not sent Slack The reply ended first",
  );
  await page.keyboard.press("Escape");
  const yes = { id: closed, allow: true };
  const late = await apps("decide", yes, "scout", 409);
  assert.match(late.error, /too late and changed nothing/);
  // The same from another chat.
  await page.locator(".chief").click();
  const { id: open } = await ask([post]);
  await elsewhere.waitFor();
  await request("/cancelled?conversation=scout", { id: open });
  await elsewhere.waitFor({ state: "hidden", timeout: 1000 });
  assert.equal(await page.getByText("Needs your OK").count(), 0);
  assert.equal(posts(), 1);

  // Two windows show the same question, and both say yes. One message is sent.
  // It takes a while, so the reply is still going.
  const answer = provider.run;
  const sending = Promise.withResolvers();
  provider.run = () => sending.promise;
  const scoutRow = page.locator(".row", { hasText: "AI Scout" });
  await scoutRow.click();
  turn = await ask([post]);
  await send.waitFor();
  const decisions = "**/integrations?conversation=scout";
  const first = Promise.withResolvers();
  let clicks = 0;
  await page.route(decisions, async (route) => {
    clicks++;
    await first.promise;
    await route.continue();
  });
  await send.dblclick();
  await card.getByRole("button", { name: "Sending…" }).waitFor();
  assert.ok(await card.getByRole("button", { name: "Sending…" }).isDisabled());
  assert.equal(await card.getByRole("button").count(), 1);
  await apps("decide", { id: await question(), allow: true });
  first.resolve();
  await card.getByText(/already said yes to this. A second answer/).waitFor();
  await until(() => posts() === 2, "the message didn't go out");
  assert.equal(clicks, 1, "a double click is one answer");
  assert.equal(await turn.turn.locator(".progress").count(), 0, "said twice");
  await shot("sending");
  await page.unroute(decisions);
  sending.resolve({ sent: true });
  await turn.done();
  provider.run = answer;
  await card.waitFor({ state: "hidden" });
  // It stays below the line, so nobody has to wonder which one counted.
  await turn.change.getByRole("alert").getByText("A second answer").waitFor();
  assert.ok((await turn.reads())[0].startsWith(sent));
  await shot("second-answer");
  assert.equal(posts(), 2);
  console.log("A late or second yes changed nothing and said so");

  // Someone who reads further up hears about a question and gets there in one
  // click. Then the access is taken away while it is on screen.
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, -2000);
  await page.getByRole("button", { name: "Jump to latest" }).waitFor();
  turn = await ask([post]);
  await page
    .getByRole("button", { name: "Needs your OK, go to request" })
    .click();
  assert.ok(await inSight(), "the question is still out of sight");
  await level("off", slack);
  await send.click();
  assert.match(results(await turn.done())[0], /App access changed/);
  assert.equal(posts(), 2);
  await card.waitFor({ state: "hidden" });
  assert.equal((await turn.reads())[0], unsent);
  await turn.change.getByRole("button").click();
  await turn.change.getByText("Didn’t work. App access changed.").waitFor();
  await level("full", slack);

  // The answer to a change is lost. Nobody can say whether it happened, and the
  // chat says so even though the reply finished.
  provider.run = () => undefined;
  turn = await ask([post, post]);
  const lost = await turn.done();
  const check = "Check Slack before you try again.";
  const maybe = "Slack Message may have been sent · See you at ten.";
  await turn.line.waitFor();
  assert.equal(await turn.said(), check);
  assert.deepEqual(await turn.reads(), [maybe, "All done."]);
  assert.equal(posts(), 3);
  assert.match(results(lost)[0], /Could not confirm the change/);
  assert.match(results(lost)[1], /Already requested in this turn/);
  console.log(
    "Discarded, withdrawn and unconfirmed changes were never repeated",
  );

  // The message is sent, and then the service gives up. The chat says both,
  // nobody is asked to do it again, and the bot hears about it with the next
  // message.
  const giveUp = { fail: { code: "server_error" } };
  provider.run = () => ({ sent: true });
  turn = await ask([post, giveUp]);
  // Nobody knows about the one before, so the same message takes a yes now, even
  // with full access.
  await card.getByText(/may already have been made earlier/).waitFor();
  assert.equal(posts(), 3);
  await send.click();
  assert.equal((await turn.ended("error")).reason, "busy");
  await turn.line.waitFor();
  assert.equal(await turn.said(), "ChatGPT isn’t answering right now.");
  assert.deepEqual(await turn.reads(), [sent]);
  const again = (turn) =>
    turn.turn.getByRole("button", { name: "Edit and try again" }).count();
  assert.equal(await again(turn), 0);
  // The way to its details is only seen by someone who points at it.
  const faded = async () =>
    (await turn.turn
      .getByRole("button", { name: "Details" })
      .evaluate((b) => getComputedStyle(b).opacity)) === "0";
  await page.locator(".chat-name").first().hover();
  assert.ok(await faded());
  await shot("done-before-it-failed");
  await turn.line.hover();
  assert.ok(!(await faded()));
  // Which message it was is among them.
  assert.equal(await turn.steps(), "Message sent Slack");
  await turn.list.locator("summary").click();
  await turn.list.getByText("See you at ten.").waitFor();
  await shot("done-details");
  await page.keyboard.press("Escape");
  await turn.list.waitFor({ state: "hidden" });
  assert.equal(posts(), 4);
  assert.match(
    JSON.stringify((await (await ask([])).done()).input),
    /made these changes: “Send message” in Slack, done\. Don’t repeat/,
  );

  // Nobody knows about the message, and the reply failed. Only the person can
  // check it, so the closed chat asks for them.
  await page.locator(".chief").click();
  provider.run = () => undefined;
  turn = await ask([post, giveUp]);
  assert.equal((await turn.ended("error")).reason, "unconfirmed");
  await scoutRow.getByText("Not sure it worked").waitFor();
  assert.equal(await scoutRow.locator(".signal").innerText(), "!");
  await shot("not-confirmed-closed");
  await scoutRow.click();
  await turn.line.waitFor();
  assert.equal(await turn.said(), check);
  assert.deepEqual(await turn.reads(), [maybe]);
  assert.equal(await again(turn), 1);
  await shot("not-confirmed");
  assert.equal(posts(), 5);
  console.log("A failed reply said what it had changed, and what it may have");

  // Stop comes too late for a message that is on its way. The chat says so at
  // once, and then what became of it.
  const arrives = Promise.withResolvers();
  provider.run = () => arrives.promise;
  turn = await ask([post]);
  // The one before wasn't confirmed either.
  await send.click();
  await until(() => posts() === 6, "the message didn't go out");
  await scoutRow.getByText("Using Slack", { exact: true }).waitFor();
  // After repeat approval the card itself shows progress in this turn.
  const repeatSending = turn.turn.getByRole("button", {
    name: "Sending…",
    exact: true,
  });
  await repeatSending.waitFor();
  assert.ok(await repeatSending.isDisabled());
  const pressed = Date.now();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await turn.change.getByText("may have been sent").waitFor();
  assert.ok(Date.now() - pressed < 1000, "too late to be of use");
  await turn.line.waitFor();
  assert.equal(await turn.said(), "Cancelled. " + check);
  assert.equal((await turn.ended("cancelled")).reason, "stopped");
  await shot("stopped-on-its-way");
  arrives.resolve({ sent: true });
  await turn.change.getByText("Message sent").waitFor();
  assert.equal(await turn.said(), "Cancelled");
  assert.deepEqual(await turn.reads(), [sent]);
  await shot("stopped-and-done");
  console.log("A stop said what became of a message that was on its way");

  // The service ends the sign-in. The bot says so, and a new one brings back
  // the access it had.
  provider.run = () => ({ found: "Invoice 13" });
  provider.accounts.get(work).status = "EXPIRED";
  const ended = await (await ask([search])).done();
  assert.match(results(ended)[0], /Gmail · Work needs a new sign-in/);
  assert.ok((await linked("Work")).lapsed);
  assert.ok((await linked("Personal")).active, "other accounts are untouched");
  const asked = provider.ran.length;
  assert.match(
    results(await (await ask([search])).done())[0],
    /needs a new sign-in/,
  );
  assert.equal(provider.ran.length, asked, "nothing more is sent to it");
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  await dialog
    .locator(".connection", { hasText: "Needs a new sign-in" })
    .click();
  await dialog.getByText("Work · Needs a new sign-in").waitFor();
  await dialog.getByText(/AI Scout keeps its access/).waitFor();
  await shot("lapsed");
  await press("Sign in again");
  await dialog.getByText("Work · Finish in your browser").waitFor();
  const [renewed, fresh] = newest();
  fresh.status = "ACTIVE";
  await dialog.getByText("Work · Connected").waitFor();
  await shot("connected");
  await press("Close");
  const back = await (await ask([search])).done();
  assert.match(results(back)[0], /Invoice 13/);
  assert.equal(provider.ran.at(-1).account, renewed);
  assert.notEqual(renewed, work);
  console.log("An ended sign-in was explained and renewed with its access");

  // Two changes to the connections at once both arrive.
  await Promise.all([
    apps("check", { id: account.id }),
    apps("check", { id: (await linked("Personal")).id }),
    apps("link", { app: "googledocs", label: "Work" }),
  ]);
  await apps("remove", { id: account.id });
  const gone = await (await ask([])).done();
  assert.ok(!offered(gone).some((name) => name.startsWith("GMAIL")));
  assert.equal(
    (await query(path, "SELECT FROM app_grants WHERE account=$1", [account.id]))
      .rowCount,
    0,
    "removing an account removes its access",
  );
  assert.ok(!provider.ran.some((r) => r.account === personal));
  const kept = JSON.stringify([
    ...(await query(path, "SELECT * FROM events")),
    ...plan.asked,
  ]);
  assert.ok(!kept.includes(provider.key), "no key in chats or model requests");
  console.log("Removing an account ended its access, and no key leaked");

  // Quitting with a message on its way. Posse can't hear the answer anymore.
  // This comes last, because a test workspace forgets its connections when it
  // closes.
  provider.run = () => new Promise(() => {});
  turn = await ask([post]);
  await until(() => posts() === 7, "the message didn't go out");
  // The chat that is open comes back after a restart. The row speaks for one
  // that isn't.
  await page.locator(".chief").click();
  const quit = Date.now();
  await stop();
  assert.ok(Date.now() - quit < 6000, "it held up quitting");
  await start();
  await page.reload();
  await scoutRow.getByText("Not sure it worked").waitFor();
  assert.equal((await turn.ended("interrupted")).reason, "unconfirmed");
  await scoutRow.click();
  await turn.line.waitFor();
  assert.equal(await turn.said(), check);
  assert.deepEqual(await turn.reads(), [maybe]);
  assert.equal(await turn.steps(), "Message may have been sent Slack");
  assert.equal(posts(), 7);
  console.log("A restart said which change to check");
}
