// Independent review of the personal vault. Portless: synthetic values, a
// stand-in for the keychain, no DNS and no network. The second half began as
// findings that didn't hold. They are explained in vault-review.md.
import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { Readable } from "node:stream";
import { fixture } from "./personal-vault-fixture.mjs";
import { Approvals } from "../controller/composio-api.ts";
import { personalVault } from "../controller/personal-vault.ts";
import { read } from "../controller/personal-vault-import.ts";
import { cardNumber } from "../controller/personal-vault-rules.ts";
import { vaultHttp } from "../controller/personal-vault-http.ts";
import { vaultTools } from "../controller/personal-vault-use.ts";
import { publicAddress } from "../controller/remote.ts";
import { recorder } from "../controller/recorder.ts";
import { standing } from "../controller/steps.ts";

const mac = { skip: process.platform !== "darwin" };
const passphrase = "synthetic review phrase";
const secret = "synthetic-review-value";
const address = "https://api.example.test/v1";

async function begin(t) {
  const f = fixture();
  t.after(f.close);
  const ask = async (op, more = {}, status = 200) => {
    const r = await f.call({ op, ...more });
    assert.equal(r.status, status, op + ": " + JSON.stringify(r.body));
    return r.body;
  };
  const entry = async (title) =>
    (await ask("state")).entries.find((e) => e.title === title);
  // Saves one entry and gives a bot access to it.
  const give = async (kind, title, values, bot = "one") => {
    const { entries, added } = await ask("add", { kind, title, values });
    const { id, revision } = entries.find((e) => e.id === added);
    await ask("grant", { id, revision, bot });
    return id;
  };
  await ask("setup", { passphrase });
  // The real approvals and the real step recorder, with a list as the database.
  const approvals = new Approvals(2000);
  const saved = [];
  const sends = [];
  let hook = async () => {};
  const steps = recorder(async (news) => {
    saved.push(news);
    if (news.state === "sent") await hook();
    return true;
  });
  const around = {
    vault: f.vault,
    wait: (...question) => approvals.wait(...question),
    active: async () => true,
    reach: async (url) => async (path, signal, headers) => {
      sends.push({ host: url.host, path, headers });
      return { statusCode: 200, headers: {}, destroy() {} };
    },
  };
  const use = (bot, name, args, signal = new AbortController().signal) =>
    steps
      .keeping(vaultTools(bot, around).find((t) => t.name === name))
      .run(args, signal);
  // Resolves with the question once it is open.
  const question = async () => {
    for (let i = 0; i < 200; i++) {
      const [open] = approvals.pending;
      if (open) return { id: open[0], ...open[1] };
      await new Promise((ok) => setTimeout(ok, 5));
    }
    assert.fail("No question came up");
  };
  return {
    ...f,
    ask,
    entry,
    give,
    approvals,
    around,
    saved,
    sends,
    use,
    question,
    onSent: (then) => (hook = then),
  };
}
const check = { secret: "API_TOKEN", address, why: "synthetic" };
const env = { value: secret, host: "api.example.test" };

// What holds today.

test("A saved secret reaches one host, once, and no step", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  const run = v.use("one", "check_with_saved_secret", check);
  const { id } = await v.question();
  assert.throws(() => v.approvals.decide("two", id, true));
  assert.equal(v.sends.length, 0);
  v.approvals.decide("one", id, true);
  assert.equal(await run, "The check succeeded.");
  assert.throws(() => v.approvals.decide("one", id, true));
  assert.equal(v.sends.length, 1);
  assert.equal(v.sends[0].host, "api.example.test");
  assert.equal(v.sends[0].headers.Authorization, "Bearer " + secret);
  assert.ok(!JSON.stringify(v.saved).includes(secret));
});

test("Other addresses never open a question", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  for (const other of [
    "http://api.example.test/",
    "https://api.example.test:8443/",
    "https://api.example.test.evil.test/",
    "https://evil.test/#api.example.test",
    "https://api.example.test@evil.test/",
    "https://user:pw@api.example.test/",
    "https://api.example.test\\@evil.test/",
    "https://API.example.test/",
    "https://api.example.test/a/../b",
    " https://api.example.test/",
    "https://api.example.test./",
    ["https://api.example.test/"],
  ])
    await assert.rejects(
      v.use("one", "check_with_saved_secret", { ...check, address: other }),
    );
  assert.equal(v.approvals.pending.size, 0);
  assert.equal(v.sends.length, 0);
});

test(
  "A no, a stop, a lock, a revoke or a change ends the use",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("env", "API_TOKEN", env);
    const attempt = async (meanwhile, answer = true) => {
      const stop = new AbortController();
      const run = v.use("one", "check_with_saved_secret", check, stop.signal);
      run.catch(() => {});
      const { id } = await v.question();
      await meanwhile(stop);
      if (v.approvals.pending.has(id)) v.approvals.decide("one", id, answer);
      await assert.rejects(run);
    };
    await attempt(() => {}, false);
    await attempt((stop) => stop.abort());
    await attempt(async () => {
      await v.ask("lock");
      await v.ask("unlock", { passphrase });
    });
    await attempt(async () =>
      v.ask("revoke", { id: (await v.entry("API_TOKEN")).id, bot: "one" }),
    );
    await v.ask("grant", { ...(await v.entry("API_TOKEN")), bot: "one" });
    // Taken back and given again is a new yes, not the old one.
    await attempt(async () => {
      const { id } = await v.entry("API_TOKEN");
      await v.ask("revoke", { id, bot: "one" });
      await v.ask("grant", { ...(await v.entry("API_TOKEN")), bot: "one" });
    });
    await attempt(async () => {
      const { id, revision } = await v.entry("API_TOKEN");
      await v.ask("edit", {
        id,
        revision,
        title: "API_TOKEN",
        values: { host: "other.example.test" },
      });
    });
    assert.equal(v.sends.length, 0);
  },
);

test("A paused bot and a locked vault offer nothing", mac, async (t) => {
  const v = await begin(t);
  await v.give("env", "API_TOKEN", env);
  v.around.active = async () => false;
  const run = v.use("one", "check_with_saved_secret", check);
  v.approvals.decide("one", (await v.question()).id, true);
  await assert.rejects(run, /active/);
  assert.equal(v.sends.length, 0);
  assert.deepEqual(vaultTools("two", v.around), []);
  await v.ask("lock");
  assert.deepEqual(vaultTools("one", v.around), []);
});

test("Lists, details and errors never carry a secret", mac, async (t) => {
  const v = await begin(t);
  await v.give("login", "Example", {
    username: "robin",
    password: secret,
    notes: secret,
  });
  const { id, revision } = await v.entry("Example");
  for (const [op, more, status] of [
    ["state", {}, 200],
    ["details", { id }, 200],
    ["edit", { id, revision, title: secret, values: {} }, 400],
    [
      "edit",
      { id, revision, title: "Example", values: { site: secret + ":x" } },
      400,
    ],
    ["add", { kind: "login", title: "B", values: { [secret]: "x" } }, 400],
    ["preview", { name: "a.txt", text: secret }, 400],
    ["unlock", { passphrase: secret }, 403],
    [secret, {}, 400],
  ])
    assert.ok(!JSON.stringify(await v.ask(op, more, status)).includes(secret));
  assert.ok(!JSON.stringify(vaultTools("one", v.around)).includes(secret));
});

test(
  "The file is private and a damaged one is never replaced",
  mac,
  async (t) => {
    const v = await begin(t);
    await v.give("login", "Example", { username: "robin", password: secret });
    assert.equal(statSync(v.file).mode & 0o777, 0o600);
    for (const part of [secret, "robin", "Example"])
      assert.ok(!readFileSync(v.file).includes(part));
    const box = readFileSync(v.file);
    box[box.length - 1] ^= 1;
    writeFileSync(v.file, box);
    const later = personalVault(v.file);
    await assert.rejects(later.unlock(passphrase), /Couldn’t open/);
    await assert.rejects(later.setup(passphrase), /already/);
    assert.deepEqual(readFileSync(v.file), box);
  },
);

test("A lost keychain key never starts the vault over", mac, async (t) => {
  const v = await begin(t);
  const before = readFileSync(v.file);
  writeFileSync(process.env.TEST_KEYCHAIN, "#!/bin/sh\nexit 44\n");
  await assert.rejects(
    personalVault(v.file).unlock(passphrase),
    /isn’t in your/,
  );
  writeFileSync(process.env.TEST_KEYCHAIN, "#!/bin/sh\nexit 51\n");
  await assert.rejects(
    personalVault(v.file).unlock(passphrase),
    /Couldn’t open/,
  );
  assert.deepEqual(readFileSync(v.file), before);
});

test("Wrong passphrases have to wait, right ones too", mac, async (t) => {
  const v = await begin(t);
  await v.ask("lock");
  for (let i = 0; i < 5; i++) await v.ask("unlock", { passphrase: "no" }, 403);
  await v.ask("unlock", { passphrase }, 429);
  v.advance(30001);
  await v.ask("unlock", { passphrase });
});

test("What a bot does never keeps the vault open", mac, async (t) => {
  const v = await begin(t);
  await v.give("contact", "Robin", { email: "robin@example.test" });
  v.advance(299000);
  const run = v.use("one", "ask_for_saved_details", {
    entry: "Robin",
    details: ["email"],
    why: "synthetic",
  });
  v.approvals.decide("one", (await v.question()).id, true);
  assert.equal(await run, "Email: robin@example.test");
  v.advance(1001);
  assert.ok((await v.ask("state")).locked);
});

test("Private networks are refused and owner requests are gated", async () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
  ])
    assert.equal(publicAddress(ip), false, ip);
  let called = false;
  const post = (owner, raw) =>
    vaultHttp(
      Object.assign(Readable.from([raw]), {
        method: "POST",
        headers: { "x-posse-protocol": "3" },
      }),
      owner,
      async () => {
        called = true;
        throw Error(secret);
      },
    );
  assert.equal((await post(false, "{}")).status, 403);
  assert.equal((await post(true, "x".repeat(2100001))).status, 413);
  assert.equal(called, false);
  assert.ok(!JSON.stringify(await post(true, "{}")).includes(secret));
  assert.equal(called, true);
});

// What didn't hold on 25 December 2026. The numbers are those in vault-review.md.

test("1. The keychain key alone doesn’t open the file", mac, async (t) => {
  const v = await begin(t);
  await v.ask("add", {
    kind: "login",
    title: "Example",
    values: { username: "robin", password: secret },
  });
  await v.ask("lock");
  // What any program of the same user could do. The passphrase is never used.
  // Every key in the keychain, on the whole file and on its encrypted part.
  const box = readFileSync(v.file);
  const line = box.subarray(0, box.indexOf("\n"));
  const rest = box.subarray(line.length + 1);
  const inner = Buffer.from(JSON.parse(line).key, "hex");
  const names = v.keys();
  assert.ok(names.length >= 2);
  let tried = 0;
  for (const name of names) {
    const key = Buffer.from(readFileSync(v.keyFile(name), "utf8"), "hex");
    if (key.length !== 32) continue;
    for (const part of [box, rest, inner])
      for (const about of ["", line, "posse-vault 2 " + JSON.parse(line).id]) {
        tried++;
        assert.throws(() => {
          const open = createDecipheriv(
            "aes-256-gcm",
            key,
            part.subarray(0, 12),
          );
          open.setAAD(Buffer.from(about)).setAuthTag(part.subarray(12, 28));
          open.update(part.subarray(28));
          open.final();
        });
      }
  }
  assert.ok(tried);
  for (const part of [secret, "robin", "Example"])
    assert.ok(!box.includes(part));
  // And the passphrase alone doesn't either.
  const name = "personal-vault-" + JSON.parse(line).id;
  const key = readFileSync(v.keyFile(name));
  rmSync(v.keyFile(name));
  await assert.rejects(v.start().unlock(passphrase), /isn’t in your/);
  writeFileSync(v.keyFile(name), "0".repeat(64));
  await assert.rejects(v.start().unlock(passphrase), /isn’t the passphrase/);
  writeFileSync(v.keyFile(name), key);
  const later = v.start();
  await assert.rejects(later.unlock("wrong synthetic one"), /isn’t the/);
  await later.unlock(passphrase);
  assert.equal(later.state().entries.length, 1);
  later.lock();
});

test("2. The question tells two entries apart", mac, async (t) => {
  const v = await begin(t);
  const add = (title, username) =>
    v.give("login", title, { username, password: secret });
  await add("Example", "first");
  await add("Example", "second");
  await add("Example (2)", "third");
  const tool = vaultTools("one", v.around)[0];
  const args = {
    entry: "Example (2)",
    details: ["username"],
    why: "synthetic",
  };
  const shown = JSON.stringify(tool.about(args));
  const run = v.use("one", tool.name, args);
  v.approvals.decide("one", (await v.question()).id, true);
  const shared = (await run).split(": ")[1];
  // Either it is the entry that has this name, or the card shows which it is.
  assert.equal(shared, "third");
  assert.ok(shown.includes(shared));
});

test("3. A failed keychain save creates no vault", mac, async (t) => {
  const f = fixture();
  t.after(f.close);
  // Says it worked, and kept nothing.
  writeFileSync(
    process.env.TEST_KEYCHAIN,
    '#!/bin/sh\nif [ "$1" = -i ];then cat >/dev/null;exit 0;fi\nexit 44\n',
  );
  const { status } = await f.call({ op: "setup", passphrase });
  f.vault.lock();
  // The next start of Posse, with nothing left in memory.
  const later = await personalVault(f.file)
    .unlock(passphrase)
    .then(
      () => true,
      () => false,
    );
  assert.ok(status !== 200 || later, "Created, and lost at the next start");
  assert.equal(status, 503);
  assert.ok(!existsSync(f.file));
});

test("6. A card with its date and code is refused too", () => {
  // The public test number of card networks.
  for (const text of [
    "4111 1111 1111 1111 12/27",
    "4111111111111111 123",
    "4111.1111.1111.1111",
  ])
    assert.ok(cardNumber(text), text);
});

test("7. An import says what it leaves out", () => {
  const { found, skipped } = read(
    "logins.csv",
    "Title,URL,Username,Password,Notes,OTPAuth\nExample,https://example.test,robin,synthetic-pass,,otpauth://totp/synthetic",
  );
  assert.equal(found.length, 1);
  assert.match(JSON.stringify({ found, skipped }), /otp/i);
  assert.deepEqual([skipped[0].column, skipped[0].codes], ["OTPAuth", true]);
  assert.ok(!JSON.stringify(skipped).includes("totp/synthetic"));
});

test("10. An older copy of the file brings no access back", mac, async (t) => {
  const v = await begin(t);
  const id = await v.give("env", "API_TOKEN", env);
  copyFileSync(v.file, v.file + ".old");
  await v.ask("revoke", { id, bot: "one" });
  await v.ask("lock");
  copyFileSync(v.file + ".old", v.file);
  await v.ask("unlock", { passphrase });
  assert.deepEqual((await v.entry("API_TOKEN")).grants, []);
});

test("11. A use that was refused isn’t “may have been”", mac, async (t) => {
  const v = await begin(t);
  const id = await v.give("env", "API_TOKEN", env);
  v.onSent(() => v.ask("revoke", { id, bot: "one" }));
  const run = v.use("one", "check_with_saved_secret", check);
  run.catch(() => {});
  v.approvals.decide("one", (await v.question()).id, true);
  await assert.rejects(run);
  assert.equal(v.sends.length, 0);
  assert.equal(standing({ state: v.saved.at(-1).state }, true), "not");
});
