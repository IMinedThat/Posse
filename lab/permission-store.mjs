// node --import tsx lab/permission-store.mjs. Disposable, Unix socket only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { apps } from "../controller/app-catalog.ts";
import { keychain } from "./personal-vault-fixture.mjs";
const bin = resolve(
  "node_modules/@embedded-postgres/" +
    process.platform +
    "-" +
    process.arch +
    "/native/bin",
);
const base = mkdtempSync(resolve(".permission-test-"));
const data = base + "/db";
const socket = process.cwd();
const number = randomInt(10000, 60000);
const run = (name, ...args) =>
  execFileSync(bin + "/" + name, args, { stdio: "pipe" });
let started = false,
  db;
try {
  Object.assign(process.env, {
    TEST_WORKSPACE: "1",
    TEST_RUN: randomUUID(),
    PERSONAL_AI_DATA: base,
    // One file for each key in this folder. The real keychain is never touched.
    TEST_KEYCHAIN: base + "/security",
  });
  writeFileSync(base + "/security", keychain, { mode: 0o700 });
  run(
    "initdb",
    "-D",
    data,
    "-U",
    "postgres",
    "-A",
    "trust",
    "--locale=C",
    "-E",
    "UTF8",
  );
  run(
    "pg_ctl",
    "-D",
    data,
    "-l",
    base + "/log",
    "-o",
    `-h '' -p ${number} -k '${socket}' -c unix_socket_permissions=0700`,
    "-w",
    "start",
  );
  started = true;
  const { connection } = await import("../controller/workspace.ts");
  Object.assign(connection, { host: socket, port: number });
  db = await import("../controller/database.ts");
  const { pool } = db;
  if (!(await pool.query("SELECT FROM migrations WHERE version=64")).rowCount)
    await pool.query(readFileSync("controller/migrations/064.sql", "utf8"));
  const { integrations } = await import("../controller/integrations.ts");
  const { load, change, ask, approvals, requirePart, view } =
    await import("../controller/permission-store.ts");
  const route = async (b) =>
    integrations("main", { action: "apps", op: "policyChange", ...b }, "");
  assert.equal(
    (await route({ do: "mode", mode: "changes", was: "usual" })).body.mode,
    "changes",
  );
  assert.notEqual(
    (await route({ do: "mode", mode: "usual", was: "usual" })).status,
    200,
  );
  await route({ do: "part", part: "files", choice: "block" });
  assert.equal(
    (await route({ op: "state", policy: true })).body.rules[0].subject,
    "files",
  );
  await assert.rejects(requirePart("main", "files"), /off/);
  const { upload } = await import("../controller/attachments.ts");
  assert.equal((await upload("main", {}, "sample.txt")).status, 422);
  const account = randomUUID(),
    revision = randomUUID();
  const known = () => ({
    app: apps.find((a) => a.id === "todoist"),
    service: "Fixture",
  });
  const b = {
    do: "add",
    account,
    revision,
    subject: "TODOIST_CREATE_TASK",
    effect: "never",
    box: "project_id",
    value: "test_project",
    hours: 1,
  };
  await assert.rejects(change("main", b, known));
  await pool.query("INSERT INTO app_grants VALUES('main',$1,'ask',$2)", [
    account,
    revision,
  ]);
  await assert.rejects(change("main", b, known));
  await route({ do: "mode", mode: "usual", was: "changes" });
  await change("main", b, known);
  const exception = (await load("main")).rules.find(
    (r) => r.account === account,
  );
  assert.ok(Date.parse(exception.expires) > Date.now());
  await assert.rejects(change("main", { ...b, effect: "ask" }, known));
  await pool.query("UPDATE app_grants SET level='read' WHERE account=$1", [
    account,
  ]);
  assert.ok(!(await load("main")).rules.some((r) => r.account));
  // A bot that may change an app unasked has to ask once the vault shared
  // something in this reply. Nothing gets as far as the network.
  const { sealed } = await import("../controller/sealed.ts");
  const { root } = await import("../controller/workspace.ts");
  const linked = randomUUID();
  await sealed(root + "/connected-apps.enc", "connected-apps").save({
    key: "ak_synthetic_fixture",
    accounts: [
      {
        id: linked,
        app: "todoist",
        label: "Fixture",
        user: "fixture",
        remote: "ca_fixture",
        active: true,
      },
    ],
  });
  const { appTools, loadApps } =
    await import("../controller/connected-apps.ts");
  await loadApps();
  await pool.query("INSERT INTO app_grants VALUES('main',$1,'full',$2)", [
    linked,
    randomUUID(),
  ]);
  const over = AbortSignal.abort(new Error("stopped before the network"));
  const attempt = async (shared, name) => {
    const turn = {
      message: "Add a task called Milk to Todoist",
      earlier: "",
      outside: false,
      shared,
    };
    const tool = (await appTools("main", randomUUID(), turn)).find((t) =>
      t.name.startsWith(name),
    );
    assert.ok(tool, name);
    const asked = [];
    // Whoever is asked says no. Without a question only the signal stops it.
    const { wait } = approvals;
    approvals.wait = () => Promise.reject(Error("declined"));
    await assert
      .rejects(
        tool.run({ content: "Milk" }, over, {
          asks: async (question, answer) => {
            asked.push(question);
            return answer;
          },
          sent: async () => assert.fail("sent"),
        }),
        shared ? /declined/ : /stopped before the network/,
      )
      .finally(() => (approvals.wait = wait));
    return asked;
  };
  assert.deepEqual(await attempt(false, "TODOIST_CREATE_TASK"), []);
  const [question] = await attempt(true, "TODOIST_CREATE_TASK");
  assert.match(question.why, /Details from your vault/);

  // The vault has its own switch, and taking everything back includes it, also
  // while it is locked.
  const { toolsFromVault, vaultRoute } =
    await import("../controller/personal-vault-live.ts");
  const open = async (op, more = {}) => {
    const r = await vaultRoute({ op, ...more });
    assert.equal(r.status, 200, op + ": " + JSON.stringify(r.body));
    return r.body;
  };
  const vaultTurn = { message: "", earlier: "", outside: false };
  const offered = async () =>
    (await toolsFromVault("main", approvals, vaultTurn, "chatgpt")).length;
  const passphrase = "synthetic store phrase";
  await open("setup", { passphrase });
  const { entries, added } = await open("add", {
    kind: "login",
    title: "Synthetic entry name",
    values: { username: "robin", password: "synthetic-store-secret" },
  });
  const { id, revision: at } = entries.find((e) => e.id === added);
  await open("grant", { id, revision: at, bot: "main" });
  assert.ok(await offered());
  await route({ do: "part", part: "vault", choice: "block" });
  assert.equal(await offered(), 0);
  await route({ do: "part", part: "vault", choice: "usual" });
  assert.ok(await offered());
  assert.equal((await open("access", { bot: "main" })).entries.length, 1);
  // A question that waits closes with the vault, however that locked.
  const [vaultTool] = await toolsFromVault(
    "main",
    approvals,
    vaultTurn,
    "chatgpt",
  );
  const waiting = vaultTool.run(
    {
      entry: "Synthetic entry name",
      details: ["username"],
      why: "Synthetic check",
    },
    new AbortController().signal,
    {
      asks: async (_, answer) => await answer,
      sent: async () => assert.fail("sent"),
    },
  );
  waiting.catch(() => {});
  assert.equal(approvals.pending.size, 1);
  await open("lock");
  assert.equal(approvals.pending.size, 0);
  await assert.rejects(waiting, /the vault locked/);
  assert.equal(vaultTurn.shared, undefined);

  const approval = ask(
    "main",
    { title: "Read", service: "Fixture" },
    new AbortController().signal,
    async ({ ask: id }, answer) => {
      assert.ok(approvals.pending.has(id));
      return answer;
    },
  );
  const denied = assert.rejects(approval);
  await route({ do: "revoke" });
  await denied;
  assert.equal((await pool.query("SELECT FROM app_grants")).rowCount, 0);
  await open("unlock", { passphrase });
  assert.equal((await open("access", { bot: "main" })).entries.length, 0);
  const history = await view("main");
  assert.ok(history.log.some((e) => e.result === "declined"));
  assert.ok(!JSON.stringify(history.log).includes(b.value));
  const vaultLog = history.log.filter((e) => e.service === "Vault");
  assert.ok(vaultLog.some((e) => e.title === "Access to an entry given"));
  assert.ok(vaultLog.some((e) => e.title === "All access taken back"));
  assert.doesNotMatch(JSON.stringify(history.log), /Synthetic entry|secret/);
  assert.equal((await view("main", history.log.at(-1).id)).log.length, 0);
  console.log(
    "Permission routes, migration, grant changes, file denial, vault access, revocation and history passed",
  );
} catch (e) {
  console.error(e.message, e.stack?.split("\n").slice(1, 4));
  process.exitCode = 1;
} finally {
  await db?.stop();
  if (started) run("pg_ctl", "-D", data, "-m", "immediate", "-w", "stop");
  rmSync(base, { recursive: true, force: true });
}
