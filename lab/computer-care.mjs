// node --import tsx lab/computer-care.mjs
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { Tickets } from "../controller/computer-care.ts";
import {
  manageDevices,
  deviceAccess,
  redeemDevice,
} from "../controller/device-store.ts";

let time = 0;
const tickets = new Tickets(() => time);
const ticket = tickets.issue({ bot: "main", generation: "one", what: "erase" });
assert.equal(tickets.redeem(ticket, "other"), undefined);
time = 120001;
assert.equal(tickets.redeem(ticket, "main"), undefined);
const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const db = {
  async query(sql, args) {
    if (sql.startsWith("INSERT")) return { rows: [{ id }] };
    if (sql.includes("SET paired=true")) {
      assert.equal(args[2], "iPad");
      return { rows: [{ conversation: "main" }] };
    }
    if (sql.startsWith("SELECT id,can_send")) {
      assert.match(sql, /FOR SHARE/);
      return { rows: [{ id, send: false, files: true }] };
    }
    if (sql.startsWith("UPDATE devices SET can_send")) {
      assert.deepEqual(args, ["main", id, false]);
      return { rowCount: 1 };
    }
    return { rowCount: 0 };
  },
};
const manage = (op, fields) => manageDevices(db, "main", { op, id, ...fields });
const invite = await manage("invite", { send: false, files: true });
const paired = await redeemDevice(db, invite.body.code, "iPad");
assert.deepEqual(await deviceAccess(db, paired.token, "main", true), {
  send: false,
  files: true,
});
assert.equal((await manage("allow", { what: "send", on: false })).status, 200);
assert.equal(
  (await manage("allow", { what: "files", on: "false" })).status,
  400,
);
assert.equal((await manage("rename", { name: "\u202eUnsafe" })).status, 400);
assert.equal((await manage("revoke")).status, 409);

mkdirSync(".lab", { recursive: true });
const root = mkdtempSync(".lab/computer-"),
  home = root + "/pai-test-main";
mkdirSync(home, { mode: 0o700 });
const socket = root + "/display";
const server = createServer((stream) => {
  let first = true;
  createInterface({ input: stream }).on("line", (line) => {
    if (first) {
      first = false;
      return;
    }
    const { op } = JSON.parse(line);
    stream.write(
      JSON.stringify({ value: op === "frame" ? "abc" : false }) + "\n",
    );
  });
});
await new Promise((r) => server.listen(socket, r));
try {
  Object.assign(process.env, {
    TEST_WORKSPACE: "1",
    PERSONAL_AI_DATA: root,
    TEST_DISPLAY: socket,
    TEST_KEEPER: root + ":" + root + "/store",
  });
  const { computer } = await import("../controller/computer.ts");
  let generation;
  const send = async (op, fields = {}, expected = 200) => {
    const { status, body } = await computer("main", {
      op,
      generation,
      ...fields,
    });
    assert.equal(status, expected, JSON.stringify(body));
    generation = body.generation ?? generation;
    return body;
  };
  const finish = async (ok = true) => {
    for (let i = 0; i < 120; i++) {
      const result = await send("careState");
      if (!result.working) {
        assert.equal(result.last.ok, ok, result.last.text);
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail("Maintenance timed out");
  };
  const ask = async (care, id) => (await send("careAsk", { care, id })).ticket;
  await send("frame");
  await send("care", { shared: true }, 409);
  const token = (await send("take")).value;
  await send("careSave", { name: "Blocked" }, 423);
  await send("leave", { token });
  await send("shutdown", {}, 409);
  await send("resume", { token: (await send("take")).value });
  await send("restart");
  await send("shutdown");
  assert.equal((await send("frame")).mode, "off");
  await send("state");
  writeFileSync(home + "/example", "original");
  await send("careSave", { name: "First" });
  await finish();
  const saved = (await send("care")).snapshots[0];
  assert.equal(saved.name, "First");
  writeFileSync(home + "/example", "new");
  await send("careDo", { ticket: await ask("restore", saved.id) });
  await finish();
  assert.equal(readFileSync(home + "/example", "utf8"), "original");
  await send("careDo", { ticket: await ask("reset") });
  await finish();
  assert(!existsSync(home + "/example"));
  assert.equal((await send("care")).snapshots.length, 3);
  writeFileSync(home + "/keep", "yes");
  writeFileSync(root + "/store/pai-test-main/" + saved.id + ".pack", "damaged");
  await send("careDo", { ticket: await ask("restore", saved.id) });
  await finish(false);
  assert(existsSync(home + "/keep"));
  const erase = await ask("erase");
  await send("careDo", { ticket: erase, typed: "bad" }, 400);
  await send("careDo", { ticket: erase, typed: "ERASE" }, 409);
  await send("careDo", { ticket: await ask("erase"), typed: "ERASE" });
  await finish();
  assert(!existsSync(home + "/keep"));
  assert.equal((await send("care")).snapshots.length, 0);
  assert.equal((await send("frame")).mode, "off");
  console.log(
    "Synthetic Linux lifecycle, snapshots, tickets and device checks passed",
  );
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}
