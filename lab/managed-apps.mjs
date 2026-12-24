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
        provider.ran.push(body);
        if (account.status !== "ACTIVE") return answer({}, 400);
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

export async function managedApps({ page, click, request, path, fixture }) {
  const { provider, plan } = fixture;
  const out = process.env.FLOW_OUT;
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: `.lab/${out}/apps-${name}.png` });
  };
  const until = async (check, what) => {
    for (let i = 0; i < 100; i++) {
      const found = await check();
      if (found) return found;
      await new Promise((ok) => setTimeout(ok, 150));
    }
    assert.fail(what);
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
  const dialog = page.getByRole("dialog");
  const press = (name) =>
    dialog.getByRole("button", { name, exact: true }).click();
  const gmail = async () => {
    await page
      .getByRole("button", { name: "Marketplace", exact: true })
      .click();
    await dialog.getByPlaceholder("Find integrations").fill("gmail");
    await dialog.locator(".connection", { hasText: "Gmail" }).first().click();
    await dialog.getByRole("heading", { name: "Gmail" }).waitFor();
  };
  const newest = () => [...provider.accounts].at(-1);

  // Connect with a key, close Marketplace, and finish in the browser later.
  await gmail();
  await dialog.getByText("Use a project key instead").click();
  await dialog.getByPlaceholder("ak_…").fill(provider.key);
  await press("Check and save key");
  await dialog.getByPlaceholder("Work or Personal").fill("Work");
  await press("Connect Gmail");
  await dialog.getByText("Work · Finish in your browser").waitFor();
  await shot("signing-in");
  await press("Close");
  newest()[1].status = "ACTIVE";
  const linked = async (label) =>
    (await apps("state")).accounts.find((a) => a.label === label);
  await until(
    async () => (await linked("Work")).active,
    "the sign-in finishes with Marketplace closed",
  );
  const [work] = newest();
  await apps("link", { app: "gmail", label: "Personal" });
  newest()[1].status = "ACTIVE";
  const personal = newest()[0];
  await until(async () => (await linked("Personal")).active, "second account");
  console.log("A sign-in finished by itself, also with Marketplace closed");

  // A bot gets one account at one level, and nothing before that.
  const scout = await bot(request, "scout");
  assert.equal(
    (
      await request("/connection?conversation=scout", {
        connection: "chatgpt",
        remote: "gpt-6.2-sol",
        generation: scout.generation,
      })
    ).status,
    200,
  );
  const { generation } = await bot(request, "scout");
  const account = await linked("Work");
  const offered = (body) =>
    (body.tools ?? []).flatMap((t) => (t.tools ?? []).map((x) => x.name));
  const results = (body) =>
    body.input
      .filter((x) => x.type === "function_call_output")
      .map((x) => x.output);
  // Sends one message to AI Scout and returns what its tools answered.
  let turns = 0;
  const ask = async (steps) => {
    const words = "Question " + ++turns;
    let last;
    plan.answer = (body) => {
      if (!JSON.stringify(body.input).includes(words))
        return [{ text: "Fine." }];
      last = body;
      const step = steps[results(body).length];
      return step ? [step] : [{ text: "All done." }];
    };
    const { revision } = (
      await query(
        path,
        "SELECT revision FROM conversations WHERE id='scout'",
      ).catch(() => [{}])
    )[0];
    const sent = await request("/send?conversation=scout", {
      id: crypto.randomUUID(),
      text: words,
      generation,
      ...(revision !== undefined && { revision }),
    });
    assert.equal(sent.status, 202, await sent.text());
    return {
      done: () =>
        until(async () => {
          const rows = await query(
            path,
            "SELECT status FROM runs WHERE conversation='scout' AND prompt=$1",
            [words],
          );
          return rows[0]?.status === "done" && last;
        }, "no answer to " + words),
    };
  };
  const tool = (slug, id = account.id) => slug + "_" + id.slice(0, 8);
  const search = {
    use: tool("GMAIL_FETCH_EMAILS"),
    args: { query: "invoice" },
  };
  const none = await (await ask([])).done();
  assert.ok(!offered(none).some((name) => name.startsWith("GMAIL")));
  await apps("access", { id: account.id, level: "read", generation });
  provider.run = (body, { app }) => ({ app, found: "Invoice 12" });
  const read = await (await ask([search])).done();
  const names = offered(read).filter((name) => name.startsWith("GMAIL"));
  assert.ok(names.includes(tool("GMAIL_FETCH_EMAILS")));
  assert.ok(!names.some((name) => /SEND|DRAFT|REPLY/.test(name)));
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

  // The person looks at another chat while AI Scout wants to send something.
  const level = async (to) => {
    const state = await apps("state");
    const grant = state.grants.find((g) => g.account === account.id);
    await apps("access", {
      id: account.id,
      level: to,
      revision: grant?.revision,
      generation,
    });
  };
  await level("ask");
  const mail = {
    use: tool("GMAIL_SEND_EMAIL"),
    args: {
      recipient_email: "ana@example.test",
      subject: "Tuesday",
      body: "See you at ten.",
    },
  };
  const sends = () =>
    provider.ran.filter((r) => r.tool_slug === "GMAIL_SEND_EMAIL").length;
  await page.locator(".chief").click();
  let turn = await ask([mail, mail]);
  const elsewhere = page.locator(".app-review.elsewhere");
  await elsewhere.getByText("AI Scout needs your OK").waitFor();
  await page
    .locator('.row[data-status="review"]', { hasText: "Needs your OK" })
    .waitFor();
  assert.equal(sends(), 0);
  await shot("elsewhere");
  await elsewhere.getByRole("button", { name: "Open chat" }).click();
  const card = page.getByRole("region", { name: "Approve change" });
  await card.getByText("See you at ten.").waitFor();
  await card.getByText("ana@example.test").waitFor();
  assert.equal(await elsewhere.count(), 0);
  await shot("approve");
  await card.getByRole("button", { name: "Approve once" }).click();
  // The model asks for the same message again. It is not sent twice.
  const twice = await turn.done();
  assert.equal(sends(), 1);
  assert.match(results(twice)[1], /Already requested in this turn/);
  await card.waitFor({ state: "hidden" });
  console.log("An approval was found from another chat and sent once");

  turn = await ask([mail]);
  await card.getByRole("button", { name: "Decline" }).click();
  assert.match(results(await turn.done())[0], /Not approved/);
  assert.equal(sends(), 1);
  // The answered card has to be gone, or the next check could take it for its own.
  await card.waitFor({ state: "hidden" });

  // Access is taken away while the request is on screen.
  turn = await ask([mail]);
  await card.waitFor();
  await level("off");
  await card.getByRole("button", { name: "Approve once" }).click();
  assert.match(results(await turn.done())[0], /App access changed/);
  assert.equal(sends(), 1);
  await level("full");

  // The answer to a change is lost. Nobody can say whether it happened.
  provider.run = () => undefined;
  const lost = await (await ask([mail, mail])).done();
  assert.equal(sends(), 2);
  assert.match(results(lost)[0], /Could not confirm the change/);
  assert.match(results(lost)[1], /Already requested in this turn/);
  provider.run = () => ({ found: "Invoice 13" });
  console.log(
    "Declined, withdrawn and unconfirmed changes were never repeated",
  );

  // The service ends the sign-in. The bot says so, and a new one brings back
  // the access it had.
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
    (await query(path, "SELECT FROM app_grants")).rowCount,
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
}
