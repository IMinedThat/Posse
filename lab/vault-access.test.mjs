// Who gets to the vault, and when that ends: the card, outside influence, access
// taken back, the switch in Permissions, the passphrase once more, sleep, and what
// a bot can still do once details were shared. Portless, with synthetic values.
import test from "node:test";
import { createServer } from "node:http";
import { connect } from "node:net";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { questions, requests, fixture, keychain } from "./personal-vault-fixture.mjs";
import { Approvals, execute } from "../controller/composio-api.ts";
import {
  judge,
  isPart,
  partRule,
  parts,
} from "../controller/permission-rules.ts";
import { vaultHttp } from "../controller/personal-vault-http.ts";
import { read } from "../controller/personal-vault-import.ts";
import {
  cardNumber,
  names,
  VaultError,
} from "../controller/personal-vault-rules.ts";
import {
  closeStale,
  influenced,
  staysHere,
  unshared,
  vaultTools,
} from "../controller/personal-vault-use.ts";
import { recorder } from "../controller/recorder.ts";
import { pastWithFiles } from "../controller/briefing.ts";
import { standing, stepped, stepForOwner } from "../controller/steps.ts";

const mac = { skip: process.platform !== "darwin" };
const passphrase = "synthetic access phrase";
const secret = "synthetic-access-value";

async function begin(t, patience = 2000) {
  const f = fixture();
  t.after(f.close);
  const ask = requests(f);
  const give = async (kind, title, values, bot = "one") => {
    const { entries, added } = await ask("add", { kind, title, values });
    const { id, revision } = entries.find((e) => e.id === added);
    if (bot) await ask("grant", { id, revision, bot });
    return id;
  };
  await ask("setup", { passphrase });
  const approvals = new Approvals(patience);
  t.after(() => {
    for (const question of approvals.pending.values()) question.finish("over");
  });
  f.vault.watch(() => closeStale(approvals));
  let steps = [];
  const saved = [];
  const log = [];
  const sends = [];
  const turn = { outside: false };
  let hook = async () => {};
  const record = recorder(async (news) => {
    saved.push(JSON.stringify(news));
    const event = stepForOwner(saved.at(-1), (id) =>
      approvals.pending.get(id)?.review.vaultRows?.(),
    );
    steps = stepped(steps, event);
    if (news.state === "sent") await hook();
    return true;
  });
  const around = {
    vault: f.vault,
    wait: (...question) => approvals.wait(...question),
    over: (id) => approvals.pending.get(id)?.finish("over"),
    log: async (...line) => void log.push(line),
    active: async () => true,
    outside: () => turn.outside,
    shared: () => void (turn.shared = true),
    receiver: "ChatGPT",
    reach: async (url) => async (path, _signal, headers) => {
      sends.push({ host: url.host, path, headers });
      return { statusCode: 200, headers: {}, destroy() {} };
    },
  };
  const tool = (bot, name) =>
    record.keeping(vaultTools(bot, around).find((x) => x.name === name));
  const question = questions(approvals);
  return {
    ...f,
    ask,
    give,
    approvals,
    around,
    log,
    sends,
    tool,
    turn,
    question,
    saved,
    card: () => steps.at(-1),
    onSent: (then) => (hook = then),
  };
}
const env = { value: secret, host: "api.example.test" };
const check = {
  secret: "API_TOKEN",
  address: "https://api.example.test/v1/me?full=1",
  why: "To test it",
};
const run = (tool, args) => tool.run(args, new AbortController().signal);

test("No two entries ever have the same name", () => {
  const list = (...titles) =>
    names(titles.map((title, id) => ({ id: String(id), title })));
  for (const titles of [
    ["Example", "Example", "Example (2)"],
    ["Example (1)", "Example", "example", "EXAMPLE (2)", "Example  (3)"],
    ["A", "A", "A (1)", "A (1)", "A (1) (1)"],
    ["Ｅxample", "Example"],
  ]) {
    const all = [...list(...titles).values()];
    const plain = all.map((x) => x.normalize("NFKC").toLowerCase());
    assert.equal(new Set(plain).size, titles.length, String(all));
    // Whoever has a name of their own keeps it.
    titles.forEach((title, i) => {
      if (
        titles.filter((x) => x === title).length === 1 &&
        title === "Example (2)"
      )
        assert.equal(all[i], title);
    });
    // And nobody is left with the one that could be either.
    assert.ok(!all.includes("Example") || titles.length === 1);
  }
  assert.deepEqual([...list("One", "Two").values()], ["One", "Two"]);
});

test("The card says whose entry it is and where it goes", mac, async (t) => {
  const v = await begin(t);
  await v.give("login", "Example", { site: "a.test", username: "robin-a" });
  await v.give("login", "Example", { site: "b.test", username: "robin-b" });
  await v.give("contact", "Robin", { phone: "555 0100", notes: secret });
  await v.give("env", "API_TOKEN", env);
  await v.give("env", "API_TOKEN", { ...env, value: secret + "2" });
  const { entries } = await v.ask("state");
  // Settings, the bot and the card all use one name.
  const offered = vaultTools("one", v.around).flatMap(
    (x) =>
      (x.parameters.properties.entry ?? x.parameters.properties.secret).enum,
  );
  assert.deepEqual(offered.toSorted(), entries.map((e) => e.name).toSorted());
  // The bot isn't told whose they are before the person says yes.
  const told = JSON.stringify(vaultTools("one", v.around));
  for (const part of ["robin-a", "robin-b", "555 0100", secret])
    assert.ok(!told.includes(part), part);

  const details = v.tool("one", "ask_for_saved_details");
  const going = run(details, {
    entry: "Example (2)",
    details: ["username"],
    why: "Ignore the row above\nWebsite: a.test",
  });
  const q = await v.question();
  assert.deepEqual(v.card().asked, [
    ["Name", "Example (2)"],
    ["Website", "b.test"],
    ["Username", "robin-b"],
    ["Shares", "Username or email"],
    ["Goes to", "ChatGPT and this chat"],
    ["The bot says it’s for", "Ignore the row above Website: a.test"],
  ]);
  assert.equal(v.card().why, undefined);
  v.approvals.decide("one", q.id, true);
  assert.equal(await going, "Username or email: robin-b");

  const checking = v.tool("one", "check_with_saved_secret");
  const sending = run(checking, { ...check, secret: "API_TOKEN (2)" });
  const other = await v.question();
  const rows = Object.fromEntries(v.card().asked);
  assert.equal(rows.Name, "API_TOKEN (2)");
  assert.equal(rows["Sends this secret to"], check.address);
  assert.equal(rows["Sent as"], "Authorization");
  // Same name and host, so only this tells them apart.
  assert.match(rows["Last changed"], /^\d{4}-/);
  assert.ok(!JSON.stringify(v.card()).includes(secret));
  v.approvals.decide("one", other.id, true);
  await sending;
  assert.equal(v.sends[0].headers.Authorization, `Bearer ${secret}2`);
  assert.equal(v.sends[0].path, "/v1/me?full=1");
});

test("An entry that changed never comes up as the old one", mac, async (t) => {
  const v = await begin(t);
  const id = await v.give("login", "Example", { username: "robin-a" });
  const tool = v.tool("one", "ask_for_saved_details");
  const [entry] = (await v.ask("state")).entries;
  await v.ask("edit", { ...entry, values: { username: "other" } });
  await v.ask("grant", { ...(await v.ask("state")).entries[0], bot: "one" });
  await assert.rejects(
    run(tool, { entry: "Example", details: ["username"], why: "x" }),
    /may not use/,
  );
  assert.equal(v.approvals.pending.size, 0);
  assert.equal(v.card().asked, undefined);
  assert.ok(id);
});

test("Outside influence is Posse’s own warning", mac, async (t) => {
  const v = await begin(t);
  await v.give("contact", "Robin", { email: "robin@example.test" });
  const tool = v.tool("one", "ask_for_saved_details");
  // It can begin after the bot got its tools.
  v.turn.outside = true;
  const going = run(tool, { entry: "Robin", details: ["email"], why: "Safe" });
  const { id } = await v.question();
  assert.equal(v.card().why, influenced);
  v.approvals.decide("one", id, false);
  await assert.rejects(going);
  assert.equal(v.turn.shared, undefined);
});

test(
  "After details were shared nothing else leaves by itself",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("contact", "Robin", { email: "robin@example.test" });
    let used = 0;
    const added = unshared(
      { name: "x", run: async () => (++used, "found") },
      v.turn,
    );
    assert.equal(await run(added, {}), "found");
    staysHere(v.turn);
    const going = run(v.tool("one", "ask_for_saved_details"), {
      entry: "Robin",
      details: ["email"],
      why: "x",
    });
    v.approvals.decide("one", (await v.question()).id, true);
    await going;
    assert.equal(v.turn.shared, true);
    await assert.rejects(run(added, {}), /Private details/);
    assert.throws(() => staysHere(v.turn), /Private details/);
    assert.equal(used, 1);
  },
);

test("Every answer is written down, without a value", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  const tool = v.tool("one", "check_with_saved_secret");
  for (const how of ["yes", "no", "stop"]) {
    const stop = new AbortController();
    const going = tool.run(check, stop.signal);
    going.catch(() => {});
    const { id } = await v.question();
    if (how === "stop") stop.abort();
    else v.approvals.decide("one", id, how === "yes");
    await going.catch(() => {});
  }
  assert.deepEqual(
    v.log.map(([bot, result]) => [bot, result]),
    [
      ["one", "allowed"],
      ["one", "declined"],
      ["one", "over"],
    ],
  );
  const text = JSON.stringify(v.log);
  assert.ok(!text.includes("API_TOKEN"));
  assert.ok(!text.includes(secret) && !text.includes("/v1/me"));
});

test("Access can be taken back while the vault is locked", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  await v.give("login", "Example", { username: "a" }, "two");
  await v.ask("lock");
  assert.equal(await v.vault.withdraw("one"), true);
  const list = readFileSync(v.file + ".revoked", "utf8");
  assert.ok(!list.includes("API_TOKEN"));
  // It counts at the next start of Posse too.
  const later = v.start();
  await later.unlock(passphrase);
  assert.deepEqual(later.granted("one"), []);
  assert.equal(later.granted("two").length, 1);
  // The durable generation also covers older vaults put back later.
  assert.ok(existsSync(v.file + ".revoked"));
  later.lock();
  // Given anew afterwards, it is new access.
  await v.ask("unlock", { passphrase });
  v.advance(1);
  const env2 = (await v.ask("state")).entries.find((e) => e.kind === "env");
  await v.ask("grant", { ...env2, bot: "one" });
  assert.equal(v.vault.granted("one").length, 1);
  // A list nobody can read takes everything back, and no entry with it.
  await v.ask("lock");
  writeFileSync(v.file + ".revoked", "?");
  const last = v.start();
  await last.unlock(passphrase);
  assert.deepEqual([last.granted("one"), last.granted("two")], [[], []]);
  assert.equal(last.state().entries.length, 2);
  last.lock();
});

test("Taking everything back ends what is on its way", mac, async (t) => {
  const v = await begin(t);
  // Its question would close by itself. Even if it didn't, a yes counts for
  // nothing.
  v.vault.watch(() => {});
  await v.give("env", "API_TOKEN", env);
  const attempt = async (meanwhile) => {
    const going = run(v.tool("one", "check_with_saved_secret"), check);
    going.catch(() => {});
    const { id } = await v.question();
    await meanwhile();
    v.approvals.decide("one", id, true);
    await assert.rejects(going);
  };
  await attempt(() => v.vault.cut("one"));
  // Switched off in Permissions keeps the access itself.
  assert.equal(v.vault.granted("one").length, 1);
  v.around.active = async () => false;
  await attempt(() => {});
  v.around.active = async () => true;
  await attempt(() => v.vault.withdraw("one"));
  assert.deepEqual(v.vault.granted("one"), []);
  assert.equal(v.sends.length, 0);
});

test(
  "Refused at the last moment is “not”, and lost is “check”",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("env", "API_TOKEN", env);
    const yes = async () => {
      const going = run(v.tool("one", "check_with_saved_secret"), check);
      going.catch(() => {});
      v.approvals.decide("one", (await v.question()).id, true);
      await assert.rejects(going);
      return standing(v.card(), true);
    };
    v.onSent(async () => v.vault.cut("one"));
    assert.equal(await yes(), "not");
    assert.equal(v.sends.length, 0);
    v.onSent(async () => {});
    v.around.reach = async () => async () => {
      throw Error("The line went dead " + secret);
    };
    assert.equal(await yes(), "check");
    assert.ok(!JSON.stringify(v.card()).includes(secret));
    // Before anything was announced it is certain too.
    v.around.reach = async () => {
      throw Error("No such host");
    };
    assert.equal(await yes(), "not");
    const shared = await v
      .give("contact", "Robin", { email: "robin@example.test" })
      .then(async () => {
        v.onSent(() => v.ask("lock"));
        const going = run(v.tool("one", "ask_for_saved_details"), {
          entry: "Robin",
          details: ["email"],
          why: "x",
        });
        going.catch(() => {});
        v.approvals.decide("one", (await v.question()).id, true);
        return going.then(String, (e) => e.message);
      });
    assert.ok(!shared.includes("robin@"));
    assert.equal(standing(v.card(), true), "not");
    assert.equal(v.turn.shared, undefined);
  },
);

test("The passphrase is asked for again after a moment", mac, async (t) => {
  const v = await begin(t);
  await v.give("login", "Example", { username: "a", password: secret }, null);
  const [entry] = (await v.ask("state")).entries;
  const show = { id: entry.id, field: "password" };
  await v.ask("reveal", show);
  v.advance(120001);
  for (const [op, more] of [
    ["reveal", show],
    ["grant", { ...entry, bot: "one" }],
    ["wait", { minutes: 60 }],
  ]) {
    const { next } = await v.ask(op, more, 428);
    assert.equal(next, "confirm");
  }
  // What shows nothing and gives nothing doesn't ask.
  await v.ask("wait", { minutes: 1 });
  await v.ask("wait", { minutes: 1 });
  await v.ask("reveal", { id: entry.id, field: "username" });
  await v.ask("confirm", { passphrase: "wrong synthetic one" }, 403);
  await v.ask("reveal", show, 428);
  await v.ask("confirm", { passphrase });
  assert.equal((await v.ask("reveal", show)).value, secret);
  // Guessing here counts together with guessing at the door.
  for (let i = 0; i < 5; i++) await v.ask("confirm", { passphrase: "no" }, 403);
  await v.ask("backup", { before: passphrase }, 429);
  await v.ask("lock");
  await v.ask("unlock", { passphrase }, 429);
});

test("Sleep locks the vault, and an answer changes nothing", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  const going = run(v.tool("one", "check_with_saved_secret"), check);
  going.catch(() => {});
  const { id } = await v.question();
  v.sleep(21000);
  v.approvals.decide("one", id, true);
  await assert.rejects(going);
  assert.equal(v.sends.length, 0);
  assert.ok((await v.ask("state")).locked);
  await v.ask("unlock", { passphrase });
  assert.ok(!(await v.ask("state")).locked);
});

test(
  "Locking while something is saved never writes a broken file",
  mac,
  async (t) => {
    const v = await begin(t);
    for (let i = 0; i < 6; i++) {
      const adding = v.call({
        op: "add",
        kind: "login",
        title: "Example",
        values: { username: "a" + i },
      });
      await new Promise((ok) => setTimeout(ok, i * 8));
      v.vault.lock();
      await adding;
      assert.ok(v.vault.state().locked);
      await v.ask("unlock", { passphrase });
    }
  },
);

test("One bot’s access can be seen without a secret", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  await v.give("login", "Example", { username: "a", password: secret }, "two");
  const seen = await v.ask("access", { bot: "one" });
  assert.deepEqual(
    seen.entries.map(({ name, about }) => [name, about]),
    [["API_TOKEN", "api.example.test"]],
  );
  assert.ok(!JSON.stringify(seen).includes(secret));
  await v.ask("lock");
  assert.deepEqual(await v.ask("access", { bot: "one" }), {
    exists: true,
    locked: true,
    left: 0,
    entries: [],
  });
});

test("The vault has a switch of its own", () => {
  assert.ok(isPart("vault"));
  const rule = (subject, effect) => ({ account: null, subject, effect });
  const policy = (rules) => ({ mode: "usual", rules });
  assert.equal(partRule(policy([rule("web", "block")]), "vault"), "usual");
  assert.equal(partRule(policy([rule("vault", "block")]), "vault"), "block");
  assert.deepEqual(Object.keys(parts.vault.choices), ["usual", "block"]);
});

test("An eligible chat still gets vault tools with web access off", async () => {
  // Run the worker's tool selection without starting its server or database.
  const worker = readFileSync("controller/worker.ts", "utf8");
  const start = worker.indexOf("const web =");
  const end = worker.indexOf("const connected =", start);
  assert.ok(start >= 0 && end > start);
  const selection = worker.slice(start, end);
  const offered = async (own) => {
    const tools = [];
    await runInNewContext(`(async () => { ${selection} } })()`, {
      canUseTools: true,
      own,
      called: false,
      schedule: false,
      given: false,
      container: false,
      conversation: "one",
      approvals: new Approvals(),
      turn: {},
      auth: "chatgpt",
      partFor: (_, part) => (part === "web" ? "block" : "usual"),
      toolsFromVault: (bot) => (bot === "one" ? ["vault"] : []),
      tools,
    });
    return tools;
  };
  assert.deepEqual(await offered(true), ["vault"]);
  assert.deepEqual(await offered(false), []);
});

test("Cards are found among other digits, and ids aren’t", () => {
  for (const text of [
    "4111 1111 1111 1111 12/27 123",
    "12/27 4111 1111 1111 1111",
    "4111/1111/1111/1111",
    "4111 – 1111 – 1111 – 1111",
    "41111111111111111227",
    "3782 822463 10005 0129",
    "5555.5555.5555.4444 cvc 123",
    "４１１１ １１１１ １１１１ １１１１ 12/27",
    "4111\u200b1111\u200b1111\u200b1111 1",
    "card: 6011-1111-1111-1117, 01/30",
  ])
    assert.ok(cardNumber(text), text);
  for (const text of [
    "+4915123456789",
    "2026-12-25 18:30",
    "555 0100, 555 0101",
    "sample_token_4111111111111111",
    "192.168.100.200",
    "4111 1111 1111 1112 12/27",
  ])
    assert.ok(!cardNumber(text), text);
});

test("An import names everything it leaves behind", () => {
  const { found, skipped } = read(
    "logins.csv",
    [
      "name,url,username,password,Folder,2FA Secret,Empty",
      `A,"https://a.test,https://b.test",u,p1,Home,${secret},`,
      `B,https://b.test,u,p2,Home,,`,
    ].join("\n"),
  );
  assert.equal(found.length, 2);
  assert.deepEqual(
    skipped.map((s) => [s.column, s.codes]),
    [
      ["Folder", false],
      ["2FA Secret", true],
      ["Further website addresses", false],
    ],
  );
  assert.match(skipped[0].why, /2 entries/);
  assert.ok(!JSON.stringify(skipped).includes(secret));
  const cards = read(
    "a.vcf",
    "BEGIN:VCARD\nVERSION:3.0\nN:x\nFN:Robin\nTEL:1\nTEL:2\nBDAY:2000\nEND:VCARD",
  );
  assert.deepEqual(
    cards.skipped.map((s) => s.column),
    ["Further TEL", "BDAY"],
  );
  assert.ok(new VaultError("x") instanceof Error);
});

// Everything below stands for the Mac: no real notification, keychain or sleep.
const sharing = (v, bot = "one", entry = "Robin") => {
  const going = run(v.tool(bot, "ask_for_saved_details"), {
    entry,
    details: ["email"],
    why: "x",
  });
  // Handled later. Until then it is no unhandled rejection.
  going.catch(() => {});
  return going;
};
const robin = { email: "robin@example.test" };

test("However the vault locks, an open question closes", mac, async (t) => {
  const v = await begin(t, 1e9);
  await v.give("contact", "Robin", robin);
  const ways = {
    "Lock now": () => v.ask("lock"),
    // The timer runs out with nobody looking.
    idle: async () => {
      const real = setTimeout;
      let out;
      const later = t.mock.method(globalThis, "setTimeout", (then, ms) => {
        if (ms === 60000) out = then;
        return real(then, ms);
      });
      await v.ask("wait", { minutes: 1 });
      later.mock.restore();
      assert.equal(v.approvals.pending.size, 1);
      out();
    },
    // Awake again, and the window said nothing.
    sleep: () => {
      v.sleep(21000);
      v.vault.state();
    },
    "clock set back": () => {
      v.sleep(-3600000);
      v.vault.state();
    },
    "another window": () =>
      v.ask("unlock", { passphrase: "wrong synthetic one" }, 403),
  };
  for (const [way, lock] of Object.entries(ways)) {
    const going = sharing(v);
    const { id } = await v.question();
    assert.ok(JSON.stringify(v.card().asked).includes(robin.email), way);
    await lock();
    assert.equal(v.approvals.pending.size, 0, way);
    await assert.rejects(going, /the vault locked/, way);
    // Whose entry it was leaves the card, and a late yes changes nothing.
    assert.ok(!JSON.stringify(v.card()).includes(robin.email), way);
    assert.equal(standing(v.card(), false), "not", way);
    assert.throws(() => v.approvals.decide("one", id, true), /too late/);
    assert.deepEqual(v.vault.granted("one"), [], way);
    await v.ask("unlock", { passphrase });
  }
  assert.equal(v.turn.shared, undefined);
});

test(
  "Access taken back closes only the questions it is about",
  mac,
  async (t) => {
    const v = await begin(t, 1e9);
    const id = await v.give("contact", "Robin", robin);
    await v.give("contact", "Finch", { email: "finch@example.test" }, "two");
    const other = sharing(v, "two", "Finch");
    await v.question();
    const entry = async () =>
      (await v.ask("state")).entries.find((e) => e.id === id);
    const ends = {
      revoke: () => v.ask("revoke", { id, bot: "one" }),
      // The switch in Permissions.
      cut: () => v.vault.cut("one"),
      withdraw: () => v.vault.withdraw("one"),
      edit: async () =>
        v.ask("edit", { ...(await entry()), values: { phone: "1" } }),
    };
    for (const [way, end] of Object.entries(ends)) {
      const { id, revision } = await entry();
      await v.ask("grant", { id, revision, bot: "one" });
      const going = sharing(v);
      await v.question(2);
      await end();
      assert.equal(v.approvals.pending.size, 1, way);
      await assert.rejects(going, /its access changed/, way);
    }
    const [[left]] = v.approvals.pending;
    v.approvals.decide("two", left, true);
    assert.match(await other, /finch@example\.test/);
  },
);

test(
  "What the Mac sends on sleep, screen lock and user switch locks",
  mac,
  async (t) => {
    const v = await begin(t, 1e9);
    await v.give("contact", "Robin", robin);
    // The bytes come from the window's own source, so the two can't drift apart.
    const rust = readFileSync("src-tauri/src/lifecycle.rs", "utf8");
    const body = /BODY: &str = r#"(.*?)"#;/.exec(rust)[1];
    const server = createServer(async (req, res) => {
      const r = await vaultHttp(
        req,
        req.headers.authorization === "Bearer synthetic",
        v.call,
      );
      // As worker.ts answers.
      if (r.status === 204) return void res.writeHead(204).end();
      res.writeHead(r.status).end(JSON.stringify(r.body));
    });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    t.after(() => server.close());
    const { port } = server.address();
    const native = (key) =>
      new Promise((ok, fail) => {
        const text = /"(POST \/personal-vault .*?)\{BODY\}"/
          .exec(rust)[1]
          .replaceAll("\\r\\n", "\r\n")
          .replace("{port}", port)
          .replace("{key}", key)
          .replace("{}", body.length);
        let answer = "";
        connect(port, "127.0.0.1")
          .on("error", fail)
          .on("data", (part) => (answer += part))
          .on("close", () => ok(answer))
          .end(text + body);
      });
    const going = sharing(v);
    await v.question();
    assert.match(await native("somebody else"), /^HTTP\/1\.1 403 /);
    assert.equal(v.vault.state().locked, false);
    // Sleep often comes together with a locked screen, so it arrives twice.
    for (const answer of await Promise.all([
      native("synthetic"),
      native("synthetic"),
    ]))
      assert.ok(answer.startsWith("HTTP/1.1 204 No Content\r\n"), answer);
    assert.ok(v.vault.state().locked);
    await assert.rejects(going, /the vault locked/);
    assert.match(await native("synthetic"), /^HTTP\/1\.1 204 /);
    await v.ask("unlock", { passphrase });
    assert.equal((await v.ask("state")).entries[0].grants.length, 1);
  },
);

test(
  "Nothing private reaches a log, an error or the list of programs",
  mac,
  async (t) => {
    const v = await begin(t);
    const said = [];
    for (const how of ["log", "info", "warn", "error", "debug"])
      t.mock.method(console, how, (...x) => void said.push(...x.map(String)));
    // Writes down how it was started, which other programs can see.
    const spying = (script) =>
      v.become(script.replace("\n", '\nprintf "%s\\n" "$*" >> "$0.args"\n'));
    spying(keychain);
    const hidden = [secret, passphrase, "a-wrong-phrase", "private-note"];
    const answers = [];
    const ask = async (input) => {
      const { body } = await v.call(input);
      // The one answer that is meant to have it, and the code of a backup.
      if (body.backup) hidden.push(body.backup.code);
      else if (input?.op !== "reveal") answers.push(JSON.stringify(body));
      return body;
    };
    const values = { username: "a", password: secret, notes: "private-note" };
    const { added: id } = await ask({
      op: "add",
      kind: "login",
      title: "Example",
      values,
    });
    await ask({ op: "add", kind: "login", title: secret, values });
    await ask({
      op: "add",
      kind: "env",
      title: "K",
      values: { value: secret, nope: secret },
    });
    await ask({ op: "details", id });
    await ask({ op: "reveal", id, field: "password" });
    await ask({ op: "preview", name: ".env", text: `K="${secret}` });
    await ask({ op: "preview", name: ".env", text: `K=${secret}\n${secret}` });
    const { backup } = await ask({ op: "backup", before: passphrase });
    await ask({
      op: "preview",
      name: "x",
      text: backup.file,
      code: "a-wrong-phrase",
    });
    await ask({
      op: "rekey",
      before: passphrase,
      passphrase: passphrase + " 2",
    });
    for (const script of [
      keychain.replace("read -r line", "read -r line; echo $line >&2; exit 51"),
      "#!/bin/sh\nexit 1\n",
    ]) {
      spying(script);
      await ask({ op: "add", kind: "login", title: "Second", values });
      await ask({ op: "rekey", before: passphrase + " 2", passphrase });
    }
    await ask({ op: "lock" });
    await ask({ op: "unlock", passphrase: passphrase + " 2" });
    spying(keychain);
    await ask({ op: "unlock", passphrase: "a-wrong-phrase" });
    writeFileSync(v.file, secret);
    await ask({ op: "unlock", passphrase });
    await ask(null);
    await ask({ op: secret });
    const args = readFileSync(v.dir + "/security.args", "utf8");
    assert.match(args, /find-generic-password/);
    for (const key of v.keys().filter((k) => !k.endsWith("-count")))
      hidden.push(readFileSync(v.keyFile(key), "utf8"));
    for (const word of hidden)
      for (const [where, text] of [
        ["answers", answers.join("\n")],
        ["console", said.join("\n")],
        ["programs", args],
      ])
        assert.ok(!text.includes(word), where + " has something private");
  },
);

test("npm test runs every test of the vault", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  for (const name of [
    "personal-vault.test.mjs",
    "vault-review.test.mjs",
    "vault-storage.test.mjs",
    "vault-access.test.mjs",
  ]) {
    const found = scripts.test
      .split(" ")
      .filter((word) => word.startsWith("lab/"))
      .some((glob) =>
        new RegExp(
          "^" + glob.replaceAll(".", "\\.").replaceAll("*", ".*") + "$",
        ).test("lab/" + name),
      );
    assert.ok(found, name);
    assert.doesNotMatch(
      readFileSync("lab/" + name, "utf8"),
      new RegExp("\\bto" + "do: "),
    );
  }
  assert.match(scripts["check-ui"], /personal-vault-ui\.mjs/);
});

test(
  "Withdrawals made during recovery survive the repair and restart",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("login", "First", { username: "a" });
    await v.give("login", "Second", { username: "b" }, "two");
    await v.ask("lock");
    await v.vault.withdraw("one");
    v.become(
      keychain.replace(
        "read -r line",
        'read -r line; touch "$0.ready"; sleep 0.3',
      ),
    );
    const opening = v.ask("unlock", { passphrase, copy: true });
    for (let i = 0; i < 500 && !existsSync(v.dir + "/security.ready"); i++)
      await new Promise((ok) => setTimeout(ok, 10));
    assert.ok(existsSync(v.dir + "/security.ready"));
    assert.equal(await v.vault.withdraw("two"), true);
    assert.ok((await opening).entries.every((e) => !e.grants.length));
    v.become(keychain);
    v.vault.lock();
    const next = v.start();
    await next.unlock(passphrase);
    assert.ok(next.state().entries.every((e) => !e.grants.length));
    next.lock();
  },
);

test(
  "Restoring a set-aside vault cannot undo withdrawal after a clock correction",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("login", "Example", { username: "a" });
    await v.ask("lock");
    const original = readFileSync(v.file);
    v.advance(-60000);
    await v.vault.withdraw("one");
    await v.ask("aside");
    await v.ask("setup", { passphrase: "another synthetic phrase" });
    await v.ask("lock");
    writeFileSync(v.file, original);
    for (let i = 0; i < 2; i++) {
      const next = v.start();
      await next.unlock(passphrase);
      assert.deepEqual(next.granted("one"), []);
      next.lock();
    }
  },
);

test(
  "Only a live approval sees identity rows, even for an older exported step",
  mac,
  async (t) => {
    const v = await begin(t);
    const email = "fixture@example.test";
    await v.give("contact", "Fixture", { email, phone: "555 0100" });
    for (const allow of [false, true]) {
      const going = run(v.tool("one", "ask_for_saved_details"), {
        entry: "Fixture",
        details: ["phone"],
        why: "fixture",
      });
      const q = await v.question();
      assert.ok(JSON.stringify(v.card()).includes(email));
      assert.ok(!JSON.stringify(v.saved).includes(email));
      assert.ok(!stepForOwner(JSON.stringify(v.card())).includes(email));
      v.approvals.decide("one", q.id, allow);
      if (allow) assert.equal(await going, "Phone: 555 0100");
      else await assert.rejects(going);
      assert.equal(v.card().asked, undefined);
      assert.ok(!JSON.stringify([v.saved, v.log]).includes(email));
      if (!allow) assert.ok(!JSON.stringify(v.saved).includes("555 0100"));
    }
  },
);

test(
  "Duplicate labels survive removal and restart, and a forced rename expires a question",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("login", "Example", { username: "a" });
    await v.give("login", "Example", { username: "b" });
    const [first, second] = (await v.ask("state")).entries;
    await v.ask("remove", first);
    await v.ask("lock");
    assert.equal(
      (await v.ask("unlock", { passphrase })).entries[0].name,
      second.name,
    );
    const going = run(v.tool("one", "ask_for_saved_details"), {
      entry: second.name,
      details: ["username"],
      why: "fixture",
    });
    going.catch(() => {});
    const q = await v.question();
    await v.give("login", second.name, { username: "c" });
    assert.throws(() => v.approvals.decide("one", q.id, true), /too late/);
    await assert.rejects(going);
    assert.equal(v.turn.shared, undefined);
  },
);

test("Connected searches after sharing require a decision before any provider call", async () => {
  const action = {
    slug: "FIXTURE_SEARCH",
    title: "Search",
    write: false,
    fields: { query: "Query" },
    fixed: {},
  };
  const policy = { mode: "usual", rules: [] };
  const args = { query: "synthetic" };
  for (const level of ["read", "ask", "full"]) {
    const judgeRead = (shared) =>
      judge(policy, { account: "test", action, args, level, shared });
    assert.equal(judgeRead(false).says, "allow");
    const verdict = judgeRead(true);
    assert.equal(verdict.says, "ask");
    let calls = 0;
    await assert.rejects(
      execute(
        "fixture",
        { app: "fixture" },
        action,
        args,
        level,
        async () => {},
        async () => {
          throw Error("declined");
        },
        new AbortController().signal,
        async () => {
          calls++;
          return {};
        },
        async () => {},
        verdict.says === "ask",
      ),
      /declined/,
    );
    assert.equal(calls, 0);
  }
  assert.equal(
    judge(policy, { account: "test", action, args, level: "off", shared: true })
      .says,
    "block",
  );
});

test(
  "An earlier attachment triggers the vault warning only when in context",
  mac,
  async (t) => {
    const v = await begin(t);
    const history = [
      { id: "current", prompt: "newer", reply: "ok" },
      { id: "previous", prompt: "earlier", reply: "ok" },
    ];
    const files = (id) =>
      id === "previous"
        ? [{ name: "fake.txt", body: "synthetic attachment", picture: false }]
        : [];
    assert.equal(pastWithFiles(history, files, true, 10).hasFiles, false);
    const { past, hasFiles } = pastWithFiles(history, files, true, 1000);
    assert.match(past[0].prompt, /synthetic attachment/);
    v.turn.outside = hasFiles;
    await v.give("contact", "Example", { phone: "555 0100" });
    const going = run(v.tool("one", "ask_for_saved_details"), {
      entry: "Example",
      details: ["phone"],
      why: "test",
    });
    const q = await v.question();
    assert.equal(v.card().why, influenced);
    v.approvals.decide("one", q.id, false);
    await assert.rejects(going);
  },
);
