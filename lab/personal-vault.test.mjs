import { Readable } from "node:stream";
import { vaultHttp } from "../controller/personal-vault-http.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fixture } from "./personal-vault-fixture.mjs";
import { read } from "../controller/personal-vault-import.ts";
import { vaultTools } from "../controller/personal-vault-use.ts";
import { personalVault } from "../controller/personal-vault.ts";

test("Bounded local import treats input as data", () => {
  assert.equal(
    read(
      "logins.csv",
      'name,url,username,password\n"One, two",https://example.test/a?token=x,user,"a""b"',
    ).found[0].values.password,
    'a"b',
  );
  assert.equal(
    read("contacts.vcf", "BEGIN:VCARD\nFN:Test\nTEL:123\nEND:VCARD").found[0]
      .values.phone,
    "123",
  );
  assert.equal(
    read(".env", 'A=$(echo nope)\nB="a\\nb"').found[0].values.value,
    "$(echo nope)",
  );
  for (const text of [
    'A="unfinished',
    'A="abc" garbage',
    "A=" + "a".repeat(1000000),
    "A=\0",
  ])
    assert.throws(() => read(".env", text));
  assert.throws(() => read("bad.csv", "username,password,password\na,b,c"));
  assert.equal(
    read("bad.csv", "username,password\na,4111111111111111").skipped.length,
    1,
  );
});
test(
  "Owner operations, expiry, encryption and fail-closed approvals",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const { vault, call, file, advance, close } = fixture();
    t.after(close);
    const passphrase = "disposable synthetic pass";
    const value = "fixture-private-value";
    const ask = async (op, more = {}, status = 200) => {
      const r = await call({ op, ...more });
      assert.equal(r.status, status);
      if (op !== "reveal") assert.ok(!JSON.stringify(r.body).includes(value));
      return r.body;
    };
    await ask("add", {}, 423);
    await ask("setup", { passphrase });
    const preview = (
      await ask("preview", {
        name: ".env",
        text: "API_TOKEN=" + value + "\nAPI_TOKEN=" + value + "\ninvalid",
      })
    ).preview;
    assert.ok(preview.rows[1].twice);
    assert.equal(preview.skipped.length, 1);
    const { token } = preview;
    await ask("import", { token, which: [2] }, 400);
    const [entry] = (await ask("import", { token, which: [0] })).entries;
    await ask("import", { token, which: [0] }, 409);
    await ask("grant", { ...entry, bot: "one" }, 400);
    const [saved] = (
      await ask("edit", { ...entry, values: { host: "api.example.test" } })
    ).entries;
    await ask("remove", entry, 409);
    await ask("grant", { ...saved, bot: "missing" }, 404);
    await ask("grant", { ...saved, bot: "one" });
    assert.ok(!readFileSync(file).includes(value));
    await ask("details", saved);
    assert.equal(
      (await ask("reveal", { ...saved, field: "value" })).value,
      value,
    );
    let count = 0,
      approved = false;
    const around = {
      vault,
      active: async () => true,
      wait: async () => {
        if (!approved) throw Error("denied");
      },
      reach: async () => async (path, signal, headers) => {
        assert.ok(headers.Authorization === "Bearer " + value);
        count++;
        return { statusCode: 200, destroy() {}, body: value };
      },
    };
    assert.deepEqual(vaultTools("two", around), []);
    const [tool] = vaultTools("one", around);
    assert.ok(!JSON.stringify(tool).includes(value));
    const args = {
      secret: "API_TOKEN",
      address: "https://api.example.test/v1",
      why: "check",
    };
    const going = {
      asks: async (_, answer) => await answer,
      sent: async () => {},
    };
    const run = (a = args, g = going) =>
      tool.run(a, new AbortController().signal, g);
    await assert.rejects(run(), /denied/);
    approved = true;
    await assert.rejects(run({ ...args, address: "https://elsewhere.test/" }));
    assert.equal(await run(), "The check succeeded.");
    await assert.rejects(
      run(args, {
        ...going,
        sent: async () => {
          await ask("revoke", { ...saved, bot: "one" });
        },
      }),
    );
    assert.equal(count, 1);
    const [current] = (await ask("state")).entries;
    await ask("grant", { ...current, bot: "one" });
    await assert.rejects(run());
    const [pending] = vaultTools("one", around);
    advance(300001);
    assert.ok((await ask("state")).locked);
    await ask("unlock", { passphrase: "wrong" }, 403);
    await ask("unlock", { passphrase });
    await assert.rejects(
      pending.run(args, new AbortController().signal, going),
    );
    const login = (
      await ask("add", {
        kind: "login",
        title: "Example",
        values: { username: "test", password: value, notes: value },
      })
    ).entries[1];
    await ask("grant", { ...login, bot: "two" });
    const [details] = vaultTools("two", around);
    const share = (fields) =>
      details.run(
        { entry: "Example", details: fields },
        new AbortController().signal,
        going,
      );
    await assert.rejects(share(["password"]));
    await assert.rejects(share(["notes"]));
    assert.equal(await share(["username"]), "Username or email: test");
    const duplicate = (
      await ask("add", {
        kind: "login",
        title: "Example",
        values: { username: "other" },
      })
    ).entries[2];
    await ask("grant", { ...duplicate, bot: "two" });
    const options = vaultTools("two", around)[0].parameters.properties.entry
      .enum;
    assert.equal(new Set(options).size, 2);
    const edited = await ask("edit", {
      ...duplicate,
      title: "Changed",
      values: {},
    });
    assert.equal(edited.revoked, 1);
    assert.deepEqual(edited.entries[2].grants, []);
    // Adding the duplicate changed the first label and expired that view.
    await ask("remove", login, 409);
    await ask(
      "remove",
      edited.entries.find((e) => e.id === login.id),
    );
    await ask("lock");
    await ask("reveal", { ...saved, field: "value" }, 423);
    writeFileSync(file, "broken");
    await assert.rejects(personalVault(file).unlock(passphrase));
    await ask("setup", { passphrase }, 409);
  },
);

test("HTTP gate refuses non-owner requests and suppresses malformed input", async () => {
  let called = false;
  const post = async (owner, method, raw, version = "3") =>
    vaultHttp(
      Object.assign(Readable.from([raw]), {
        method,
        headers: { "x-posse-protocol": version },
      }),
      owner,
      async () => {
        called = true;
      },
    );
  assert.equal((await post(false, "POST", "{}")).status, 403);
  assert.equal((await post(true, "GET", "{}")).status, 403);
  assert.equal((await post(true, "POST", "{}", "2")).status, 403);
  const bad = await post(true, "POST", "{private");
  assert.equal(bad.status, 400);
  assert.ok(!JSON.stringify(bad).includes("private"));
  assert.equal(called, false);
});

test("Only a confirmed native lock gets an acknowledgement", async () => {
  const post = (body, route, owner = true) =>
    vaultHttp(
      Object.assign(Readable.from([JSON.stringify(body)]), {
        method: "POST",
        headers: { "x-posse-protocol": "3" },
      }),
      owner,
      route,
    );
  const native = { op: "lock", ack: true };
  const reply =
    (locked, status = 200) =>
    async () => ({ status, body: { locked } });
  assert.equal((await post(native, reply(true), false)).status, 403);
  for (const respond of [reply(false), reply(undefined), reply(true, 503)])
    assert.equal((await post(native, respond)).status, 503);
  assert.equal(
    (await post({ op: "state", ack: true }, reply(true))).status,
    200,
  );
  assert.equal((await post({ op: "lock" }, reply(true))).status, 200);
  const f = fixture();
  try {
    if (process.platform === "darwin")
      await f.vault.setup("synthetic native lock");
    assert.equal((await post(native, f.call)).status, 204);
    assert.ok(f.vault.state().locked);
  } finally {
    f.close();
  }
});

test("Locking clears live and cached Vault approval rows", async () => {
  const { blank, keep, recall, hideVaultRows, hideCachedVaultRows } =
    await import("../ui/thread.ts");
  const rows = [["Email", "fixture@example.test"]];
  const thread = {
    ...blank,
    cursor: 1,
    messages: [
      {
        steps: [
          { service: "Vault", asked: rows },
          { service: "Other", asked: rows },
        ],
      },
    ],
  };
  keep("disposable", thread);
  hideCachedVaultRows();
  for (const view of [hideVaultRows(thread), recall("disposable")]) {
    const [vault, other] = view.messages[0].steps;
    assert.equal(vault.asked, undefined);
    assert.deepEqual(other.asked, rows);
  }
  keep("disposable", blank);
});
