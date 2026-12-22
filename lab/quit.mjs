// Quitting must never leave the database running, and a database left by a
// force quit must not stop the next start.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code === "ESRCH") return false;
    throw e;
  }
};
export async function quit({ request, path, start, stop, server, worker }) {
  const database = () =>
    Number(
      readFileSync(path + "postgres/postmaster.pid", "utf8").split("\n")[0],
    );
  const id = randomUUID();
  assert.equal(
    (
      await request("/send", {
        id,
        text: "Capital of France? Reply with only the city name.",
      })
    ).status,
    202,
  );
  // Read through the API so the check covers the reopened workspace.
  const saved = async () => {
    const body = await (await request("/tasks", { op: "list" })).json();
    return body.items.some((item) => item.id === id);
  };
  for (let i = 0; !(await saved()); i++) {
    assert.ok(i < 100, "Message was not saved");
    await delay(100);
  }

  let postgres = database();
  process.kill(worker(), "SIGSTOP");
  const began = Date.now();
  await stop();
  assert.equal(alive(postgres), false, "Database left running after quitting");
  console.log(
    "Stuck worker closed with its database",
    Date.now() - began,
    "ms",
  );
  await start();
  assert.ok(await saved());

  postgres = database();
  const exited = new Promise((ok) => server().once("exit", ok));
  server().kill("SIGKILL");
  await exited;
  assert.ok(alive(postgres));
  await start();
  assert.notEqual(database(), postgres);
  assert.equal(alive(postgres), false);
  assert.ok(await saved());
  console.log("Force quit recovered on the next start with its messages");
}
