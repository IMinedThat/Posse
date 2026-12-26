// How the vault is kept: a move from the earlier format, a new passphrase, damage,
// a second copy, backups, and saves that stop halfway. Portless, with synthetic
// values and a stand-in for the keychain. See vault-review.md.
import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fixture, keychain } from "./personal-vault-fixture.mjs";
import { keep } from "../controller/keychain.ts";
import { replaceFile } from "../controller/safe-file.ts";
import { sealed } from "../controller/sealed.ts";

const mac = {
  skip: process.platform !== "darwin",
};
const passphrase = "synthetic storage phrase";
const secret = "synthetic-storage-value";
const login = {
  kind: "login",
  title: "Example",
  values: { site: "example.test", username: "robin", password: secret },
};
function begin(t) {
  const f = fixture();
  t.after(f.close);
  const ask = async (op, more = {}, status = 200) => {
    const r = await f.call({ op, ...more });
    assert.equal(r.status, status, op + ": " + JSON.stringify(r.body));
    return r.body;
  };
  return { ...f, ask };
}
const password = async (vault, entry) => vault.reveal(entry.id, "password");
const head = (file) => JSON.parse(readFileSync(file, "utf8").split("\n")[0]);

// Exactly what controller/personal-vault.ts wrote before 26 December 2026.
function former(v, { grants = [], phrase = passphrase } = {}) {
  const key = randomBytes(32);
  mkdirSync(v.keyFile("").slice(0, -1), { recursive: true });
  writeFileSync(v.keyFile("personal-vault"), key.toString("hex"));
  const salt = randomBytes(16);
  const hash = scryptSync(phrase, salt, 32, {
    N: 65536,
    maxmem: 128 * 1024 * 1024,
  });
  const iv = randomBytes(12);
  const seal = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([
    seal.update(
      JSON.stringify({
        version: 1,
        door: { salt: salt.toString("hex"), hash: hash.toString("hex") },
        minutes: 15,
        entries: [
          {
            id: "old",
            revision: "r",
            changed: 5,
            grants,
            kind: "login",
            title: "Example",
            values: {
              ...login.values,
              site: "https://example.test",
              notes: "n",
            },
          },
        ],
      }),
    ),
    seal.final(),
  ]);
  writeFileSync(v.file, Buffer.concat([iv, seal.getAuthTag(), body]), {
    mode: 0o600,
  });
  return readFileSync(v.file);
}

test("An earlier vault moves to the new protection", mac, async (t) => {
  const v = begin(t);
  const before = former(v, { grants: [{ bot: "one", since: 1 }] });
  assert.deepEqual(
    [v.vault.state().exists, v.vault.state().locked],
    [true, true],
  );
  await v.ask("setup", { passphrase }, 409);
  await v.ask("unlock", { passphrase: "wrong synthetic one" }, 403);
  assert.deepEqual(readFileSync(v.file), before);
  const state = await v.ask("unlock", { passphrase });
  assert.equal(state.notice, "protected");
  assert.equal(state.minutes, 15);
  // Nobody can tell whether this was the last file, so bots start without.
  assert.deepEqual(state.entries[0].grants, []);
  assert.equal(await password(v.vault, state.entries[0]), secret);
  assert.equal(head(v.file)["posse-vault"], 2);
  assert.equal(statSync(v.file).mode & 0o777, 0o600);
  // Another Posse on this Mac may still have a vault with the earlier key.
  assert.ok(v.keys().includes("personal-vault"));
  const later = v.start();
  await later.unlock(passphrase);
  assert.equal(later.state().notice, undefined);
  assert.equal(await password(later, later.state().entries[0]), secret);
  later.lock();
});

test("A move that can’t be proven leaves the earlier vault", mac, async (t) => {
  const v = begin(t);
  const before = former(v);
  const works = keychain;
  // Says yes to a new key and keeps nothing.
  v.become(works.replace("read -r line", "read -r line; exit 0"));
  await v.ask("unlock", { passphrase }, 503);
  assert.deepEqual(readFileSync(v.file), before);
  assert.ok(v.vault.state().locked);
  // Refuses new keys altogether.
  v.become(works.replace("read -r line", "exit 51"));
  await v.ask("unlock", { passphrase }, 503);
  assert.deepEqual(readFileSync(v.file), before);
  // No room for a new file.
  v.become(works);
  mkdirSync(v.file + ".tmp");
  await v.ask("unlock", { passphrase }, 503);
  assert.deepEqual(readFileSync(v.file), before);
  assert.deepEqual(v.keys(), ["personal-vault"]);
  rmdirSync(v.file + ".tmp");
  const state = await v.ask("unlock", { passphrase });
  assert.equal(await password(v.vault, state.entries[0]), secret);
});

test("A restored earlier vault brings no access back", mac, async (t) => {
  const v = begin(t);
  const before = former(v, { grants: [{ bot: "one", since: 1 }] });
  await v.ask("unlock", { passphrase });
  await v.ask("lock");
  writeFileSync(v.file, before);
  const { entries } = await v.ask("unlock", { passphrase });
  assert.deepEqual(entries[0].grants, []);
});

test("A new passphrase makes earlier copies useless", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  await v.ask("add", login);
  copyFileSync(v.file, v.file + ".backup");
  const old = head(v.file);
  const next = "another synthetic phrase";
  await v.ask(
    "rekey",
    { before: "wrong synthetic one", passphrase: next },
    403,
  );
  await v.ask("rekey", { before: passphrase, passphrase: "short" }, 400);
  await v.ask("rekey", { before: passphrase, passphrase: next });
  const now = head(v.file);
  for (const part of ["id", "salt", "key"])
    assert.notEqual(now[part], old[part]);
  assert.ok(!v.keys().some((k) => k.includes(old.id)));
  assert.equal(head(v.file + ".copy").id, now.id);
  await v.ask("add", { ...login, title: "Second" });
  await v.ask("lock");
  await v.ask("unlock", { passphrase }, 403);
  const { entries } = await v.ask("unlock", { passphrase: next });
  assert.equal(entries.length, 2);
  await v.ask("lock");
  copyFileSync(v.file + ".backup", v.file);
  await v.ask("unlock", { passphrase }, 503);
  await v.ask("unlock", { passphrase: next }, 503);
});

test("A failed new passphrase keeps the old one", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  await v.ask("add", login);
  const before = readFileSync(v.file);
  const keys = v.keys();
  mkdirSync(v.file + ".tmp");
  await v.ask(
    "rekey",
    { before: passphrase, passphrase: "another synthetic phrase" },
    503,
  );
  rmdirSync(v.file + ".tmp");
  assert.deepEqual(readFileSync(v.file), before);
  assert.deepEqual(v.keys(), keys);
  // Still open, and it still saves with the old one.
  await v.ask("add", { ...login, title: "Second" });
  await v.ask("lock");
  assert.equal((await v.ask("unlock", { passphrase })).entries.length, 2);
});

test("A failed save changes nothing and access stays", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  const { entries } = await v.ask("add", login);
  await v.ask("grant", { ...entries[0], bot: "one" });
  const before = readFileSync(v.file);
  mkdirSync(v.file + ".tmp");
  await v.ask("add", { ...login, title: "Second" }, 503);
  rmdirSync(v.file + ".tmp");
  assert.deepEqual(readFileSync(v.file), before);
  await v.ask("lock");
  const again = await v.ask("unlock", { passphrase });
  assert.equal(again.entries.length, 1);
  assert.equal(again.entries[0].grants.length, 1);
  // The number in the keychain can't be raised, so nothing is saved either.
  v.become(keychain.replace("read -r line", "exit 51"));
  await v.ask("add", { ...login, title: "Second" }, 503);
  assert.deepEqual(readFileSync(v.file), before);
});

test("A power cut halfway loses access and no entry", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  const { entries } = await v.ask("add", login);
  await v.ask("grant", { ...entries[0], bot: "one" });
  await v.ask("lock");
  // The number went up, and the file for it never arrived.
  const count = v.keys().find((k) => k.endsWith("-count"));
  const n = Number(readFileSync(v.keyFile(count), "utf8").slice(6));
  writeFileSync(v.keyFile(count), "count." + String(n + 1).padStart(16, "0"));
  writeFileSync(v.file + ".tmp", "half");
  const later = v.start();
  await later.unlock(passphrase);
  const state = later.state();
  assert.equal(state.notice, "older");
  assert.deepEqual(state.entries[0].grants, []);
  assert.equal(await password(later, state.entries[0]), secret);
  assert.ok(!existsSync(v.file + ".tmp"));
  later.lock();
  // A number that is missing counts the same.
  await v.ask("unlock", { passphrase });
  await v.ask("grant", { ...v.vault.state().entries[0], bot: "one" });
  await v.ask("lock");
  rmSync(v.keyFile(count));
  const last = await v.ask("unlock", { passphrase });
  assert.deepEqual(last.entries[0].grants, []);
});

test("Locking during a save keeps all of it or none", mac, async (t) => {
  // Whatever moment these hit, nothing from before may be lost or half there.
  for (const moment of [0, 4, 10, 16, 20, 26, 36]) {
    const f = fixture();
    t.after(f.close);
    const ask = async (op, more) => (await f.call({ op, ...more })).body;
    await ask("setup", { passphrase });
    const { entries } = await ask("add", {
      kind: "login",
      title: "Before",
      values: { username: "robin", password: "synthetic" },
    });
    const { id, revision } = entries[0];
    await ask("grant", { id, revision, bot: "one" });
    const { preview } = await ask("preview", {
      name: ".env",
      text: "DEMO=synthetic",
    });
    const taking = f.call({ op: "import", token: preview.token, which: [0] });
    await delay(moment);
    await ask("lock");
    const { status } = await taking;
    const after = await ask("unlock", { passphrase });
    assert.equal(after.locked, false);
    assert.equal(after.notice, undefined);
    assert.equal(after.entries.find((e) => e.id === id).grants.length, 1);
    if (status === 200) assert.equal(after.entries.length, 2);
    else assert.equal(status, 423);
  }
});
test("The second copy opens when the file is damaged", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  const { entries } = await v.ask("add", login);
  await v.ask("grant", { ...entries[0], bot: "one" });
  await v.ask("lock");
  const good = readFileSync(v.file);
  assert.deepEqual(readFileSync(v.file + ".copy"), good);
  const flipped = (at) => {
    const box = Buffer.from(good);
    box[at] = box[at] === 0x30 ? 0x31 : 0x30;
    return box;
  };
  const salt = good.indexOf('"salt":"') + 8;
  const count = good.indexOf('"count":') + 8;
  for (const box of [
    flipped(good.length - 1),
    flipped(salt),
    flipped(count),
    good.subarray(0, 40),
    good.subarray(0, good.length - 9),
    Buffer.from(good.toString("latin1").replace(/.*\n/, "{\n"), "latin1"),
    Buffer.alloc(0),
  ]) {
    writeFileSync(v.file, box);
    const { error, next } = await v.ask("unlock", { passphrase }, 503);
    assert.match(error, /Couldn’t open/);
    assert.equal(next, "copy");
    assert.deepEqual(readFileSync(v.file), box);
    await v.ask("setup", { passphrase }, 409);
  }
  await v.ask("unlock", { passphrase: "wrong synthetic", copy: true }, 403);
  const state = await v.ask("unlock", { passphrase, copy: true });
  assert.equal(state.entries[0].grants.length, 1);
  assert.equal(await password(v.vault, state.entries[0]), secret);
  // What was damaged is still there, beside the one that works again.
  assert.ok(readdirSync(v.dir).some((f) => f.includes(".damaged-")));
  await v.ask("lock");
  await v.ask("unlock", { passphrase });
});

test("A missing file isn’t an empty vault", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  await v.ask("add", login);
  await v.ask("lock");
  rmSync(v.file);
  assert.ok(v.vault.state().exists);
  await v.ask("setup", { passphrase }, 409);
  assert.equal((await v.ask("unlock", { passphrase }, 503)).next, "copy");
  const { entries } = await v.ask("unlock", { passphrase, copy: true });
  assert.equal(entries.length, 1);
});

test("Another file in its place is never overwritten", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  copyFileSync(v.file, v.file + ".backup");
  await v.ask("add", login);
  copyFileSync(v.file + ".backup", v.file);
  await v.ask("add", { ...login, title: "Second" }, 409);
  assert.ok(v.vault.state().locked);
  assert.deepEqual(readFileSync(v.file), readFileSync(v.file + ".backup"));
});

test("A newer format is left alone", mac, async (t) => {
  const v = begin(t);
  writeFileSync(v.file, '{"posse-vault":3,"x":1}\nabc');
  assert.match(
    (await v.ask("unlock", { passphrase }, 503)).error,
    /newer version/,
  );
  assert.equal(readFileSync(v.file, "utf8"), '{"posse-vault":3,"x":1}\nabc');
});

test("A vault nobody can open is kept beside a new one", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  await v.ask("add", login);
  await v.ask("aside", {}, 409);
  await v.ask("lock");
  const before = readFileSync(v.file);
  assert.equal((await v.ask("aside")).exists, false);
  const kept = readdirSync(v.dir).find((f) => /\.kept-\d+$/.test(f));
  assert.deepEqual(readFileSync(v.dir + "/" + kept), before);
  await v.ask("setup", { passphrase: "another synthetic phrase" });
  await v.ask("lock");
  // Back by its old name, it opens as before.
  copyFileSync(v.dir + "/" + kept, v.file);
  assert.equal((await v.ask("unlock", { passphrase })).entries.length, 1);
});

test(
  "A backup opens without this keychain, and only with its code",
  mac,
  async (t) => {
    const v = begin(t);
    await v.ask("setup", { passphrase });
    const { entries } = await v.ask("add", login);
    await v.ask("add", {
      kind: "env",
      title: "API_TOKEN",
      values: { value: secret, host: "api.example.test" },
    });
    await v.ask("grant", { ...entries[0], bot: "one" });
    await v.ask("backup", {}, 403);
    await v.ask("backup", { before: "wrong synthetic one" }, 403);
    const { file, code } = (await v.ask("backup", { before: passphrase }))
      .backup;
    for (const part of [secret, "robin", "Example", "one", code])
      assert.ok(!file.includes(part) || part === "one");
    assert.match(code, /^(?:[0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    // Another Mac: another keychain and another vault.
    const other = begin(t);
    await other.ask("setup", { passphrase: "another synthetic phrase" });
    const name = "Posse.posse-vault";
    await other.ask("preview", { name, text: file }, 403);
    await other.ask(
      "preview",
      {
        name,
        text: file,
        code: code.replace(/^./, (c) => (c === "7" ? "8" : "7")),
      },
      403,
    );
    await other.ask("preview", { name, text: file.slice(0, -20), code }, 400);
    const { preview } = await other.ask("preview", {
      name,
      text: file,
      code: code.toLowerCase().replaceAll("-", " "),
    });
    assert.equal(preview.rows.length, 2);
    assert.ok(!JSON.stringify(preview).includes(secret));
    const { entries: back } = await other.ask("import", {
      token: preview.token,
      which: [0, 1],
    });
    assert.ok(back.every((e) => !e.grants.length));
    assert.equal(await password(other.vault, back[0]), secret);
  },
);

test(
  "Shared storage proves a new key and keeps the last file",
  mac,
  async (t) => {
    const v = begin(t);
    const file = v.dir + "/accounts.enc";
    v.become('#!/bin/sh\n[ "$1" = -i ] && exit 0\nexit 44\n');
    await assert.rejects(
      sealed(file, "accounts").save({ a: 1 }),
      /keep this key/,
    );
    assert.ok(!existsSync(file));
    v.become(keychain);
    await sealed(file, "accounts").save({ a: 1 });
    assert.deepEqual(await sealed(file, "accounts").load(), { a: 1 });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const box = sealed(file, "accounts");
    await box.load();
    const before = readFileSync(file);
    mkdirSync(file + ".tmp");
    await assert.rejects(box.save({ a: 2 }));
    rmdirSync(file + ".tmp");
    assert.deepEqual(readFileSync(file), before);
    await box.save({ a: 2 });
    assert.deepEqual(await sealed(file, "accounts").load(), { a: 2 });
    await assert.rejects(
      replaceFile(file, Buffer.from("new"), () => {
        throw Error("no");
      }),
    );
    assert.deepEqual(await sealed(file, "accounts").load(), { a: 2 });
    await keep("Posse accounts", "x", "a".repeat(20));
  },
);

test(
  "A refused device key leaves both copies usable after editing",
  mac,
  async (t) => {
    const v = begin(t);
    await v.ask("setup", { passphrase });
    await v.ask("add", login);
    v.become(keychain.replace("read -r line", "exit 51"));
    await v.ask(
      "rekey",
      { before: passphrase, passphrase: "another synthetic phrase" },
      503,
    );
    v.become(keychain);
    await v.ask("add", { ...login, title: "Second" });
    v.vault.lock();
    for (const copy of [false, true]) {
      const next = v.start();
      await next.unlock(passphrase, copy);
      assert.equal(next.state().entries.length, 2);
      assert.equal(await password(next, next.state().entries[0]), secret);
      next.lock();
    }
  },
);

test(
  "The destination is checked again after the keychain answers",
  mac,
  async (t) => {
    const v = begin(t);
    await v.ask("setup", { passphrase });
    copyFileSync(v.file, v.dir + "/replacement");
    await v.ask("add", login);
    v.become(
      keychain.replace(
        "read -r line",
        'read -r line; cd "$(dirname "$0")"; cp replacement vault.enc',
      ),
    );
    await v.ask("add", { ...login, title: "Second" }, 409);
    assert.ok(v.vault.state().locked);
    assert.deepEqual(
      readFileSync(v.file),
      readFileSync(v.dir + "/replacement"),
    );
  },
);

test(
  "A stale or missing copy is repaired and a failed repair is visible",
  mac,
  async (t) => {
    const v = begin(t);
    const copy = v.file + ".copy";
    await v.ask("setup", { passphrase });
    mkdirSync(copy + ".tmp");
    assert.equal((await v.ask("add", login)).degraded, true);
    await v.ask("lock");
    const latest = readFileSync(v.file);
    rmdirSync(copy + ".tmp");
    assert.equal((await v.ask("unlock", { passphrase })).degraded, false);
    assert.deepEqual(readFileSync(copy), latest);
    await v.ask("lock");
    rmSync(copy);
    await v.ask("unlock", { passphrase });
    assert.deepEqual(readFileSync(copy), latest);
    await v.ask("lock");
    const old = readFileSync(copy);
    await v.ask("unlock", { passphrase });
    await v.ask("add", { ...login, title: "Second" });
    await v.ask("lock");
    writeFileSync(copy, old);
    rmSync(v.file);
    const recovered = await v.ask("unlock", { passphrase, copy: true });
    assert.equal(recovered.entries.length, 1);
    assert.equal(recovered.notice, "older");
  },
);

test("Unavailable storage or a missing key stops edits", mac, async (t) => {
  const v = begin(t);
  await v.ask("setup", { passphrase });
  const primary = readFileSync(v.file);
  const key = v.keyFile("personal-vault-" + head(v.file).id);
  const original = readFileSync(key);
  rmSync(key);
  await v.ask("add", login, 409);
  assert.ok(v.vault.state().locked);
  assert.deepEqual(readFileSync(v.file), primary);
  assert.equal((await v.ask("unlock", { passphrase }, 503)).next, undefined);
  writeFileSync(key, original);
  await v.ask("unlock", { passphrase });
  rmSync(v.file);
  rmSync(v.file + ".copy");
  assert.ok(v.vault.state().locked);
  await v.ask("add", login, 423);
});

test(
  "A damaged primary identifier offers only a verified copy",
  mac,
  async (t) => {
    const v = begin(t);
    await v.ask("setup", { passphrase });
    await v.ask("add", login);
    await v.ask("lock");
    const bytes = readFileSync(v.file);
    const at = bytes.indexOf(head(v.file).id);
    bytes[at] = bytes[at] === 48 ? 49 : 48;
    writeFileSync(v.file, bytes);
    assert.equal(
      (await v.ask("unlock", { passphrase: "incorrect" }, 503)).next,
      undefined,
    );
    assert.equal((await v.ask("unlock", { passphrase }, 503)).next, "copy");
    assert.deepEqual(readFileSync(v.file), bytes);
    const state = await v.ask("unlock", { passphrase, copy: true });
    assert.equal(await password(v.vault, state.entries[0]), secret);
  },
);
