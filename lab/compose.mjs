import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { rmSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const run = randomUUID();
const dir = ".lab/test-" + run;
const db = "trial_" + run.replaceAll("-", "");
const admin = new Client({
  host: "127.0.0.1",
  port: 55444,
  password: readFileSync(".lab/compose/password", "utf8"),
  user: "postgres",
  database: "postgres",
  connectionTimeoutMillis: 5000,
});
const base = "http://127.0.0.1:4318";
let worker;
async function start() {
  worker = spawn(
    process.execPath,
    ["--import", "tsx", "controller/worker.ts"],
    {
      env: {
        ...process.env,
        PERSONAL_AI_DATA: ".lab",
        TEST_WORKSPACE: "1",
        COMPOSE_TRIAL: "1",
        TEST_RUN: run,
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error("Worker not ready")), 15000);
    worker.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("Ready.")) {
        clearTimeout(timer);
        ok();
      }
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      fail(Error("Worker exited"));
    });
  });
}
async function stop(signal) {
  if (!worker || worker.exitCode !== null || worker.signalCode !== null) return;
  const exit = once(worker, "exit");
  worker.kill(signal);
  await exit;
}
const headers = () => ({
  authorization: "Bearer " + readFileSync(dir + "/owner", "utf8"),
});
const send = async (id, text) =>
  assert.equal(
    (
      await fetch(base + "/send", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ id, text, generation: 0 }),
      })
    ).status,
    202,
  );
async function waitFor(id, kind) {
  for (let i = 0; i < 600; i++) {
    const { events } = await (
      await fetch(base + "/export", { headers: headers() })
    ).json();
    const rows = events.filter((e) => e.run === id);
    if (rows.some((e) => e.kind === "error")) throw Error("Engine failed");
    if (rows.some((e) => e.kind === kind)) return rows;
    await delay(50);
  }
  throw Error("Missing event " + kind);
}
await admin.connect();
try {
  await admin.query("CREATE DATABASE " + db);
  try {
    await start();
    const id = randomUUID();
    await send(
      id,
      "Write a long story about a sailing trip in twenty paragraphs.",
    );
    await waitFor(id, "text");
    await stop("SIGKILL");
    await start();
    const rows = await waitFor(id, "interrupted");
    assert.equal(rows.filter((e) => e.kind === "user").length, 1);
    assert.equal(rows.filter((e) => e.kind === "interrupted").length, 1);
    const next = randomUUID();
    await send(next, "Answer in one word. What is the capital of France?");
    assert.ok((await waitFor(next, "done")).some((e) => e.kind === "text"));
    assert.deepEqual(await waitFor(id, "interrupted"), rows);
    console.log(
      "Compose PostgreSQL survived a mid-stream worker kill. No replay. Next turn completed.",
    );
  } finally {
    await stop("SIGTERM");
    await admin.query("DROP DATABASE " + db + " WITH (FORCE)");
    rmSync(dir, { recursive: true, force: true });
  }
} finally {
  await admin.end();
}
