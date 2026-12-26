// node lab/perf-stream.mjs
// Measure /send through the terminal database update with a loopback plan.
// First text is relative to the first write, tail to the end of the stream.
// Polling every 5 ms limits the precision. Timings and read sizes vary.
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import pg from "pg";

async function free() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return [4317, 4318, 4319, 4328, 55442, 55443, 55444, 55448].includes(port)
    ? free()
    : port;
}

// --- The workspace -----------------------------------------------------------
const run = randomUUID(),
  path = `build/perf-stream/test-${run}/`;
const web = await free();
let data = await free();
while (web === data) data = await free();
let server, db;
async function start() {
  server = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "./lab/perf-ports.mjs",
      "controller/main.ts",
    ],
    {
      env: {
        PERSONAL_AI_DATA: "build/perf-stream",
        PATH: process.env.PATH,
        HOME: process.cwd() + "/" + path,
        LANG: "en_US.UTF-8",
        TEST_WORKSPACE: "1",
        TEST_FIRST_RUN: "1",
        TEST_NO_LOCAL: "1",
        TEST_PLAN: "http://127.0.0.1:" + provider.address().port,
        TEST_RUN: run,
        NATIVE_SMOKE: "0",
        PERF_WEB: String(web),
        PERF_DATA: String(data),
      },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    },
  );

  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
    server.once("exit", () => fail(Error("The controller stopped")));
  });
}
async function stop() {
  await db?.end().catch(() => {});
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
const owner = () => readFileSync(path + "owner", "utf8");
const request = (route, body) =>
  fetch(`http://127.0.0.1:${web}${route}`, {
    method: "POST",
    headers: { authorization: "Bearer " + owner() },
    body: JSON.stringify({ generation: 0, ...body }),
  });
async function seed() {
  await request("/bots", { op: "welcomed" });
  db = new pg.Client({
    host: "127.0.0.1",
    port: data,
    user: "postgres",
    database: "postgres",
    password: readFileSync(path + "password", "utf8"),
  });
  db.on("error", () => {});
  await db.connect();
}

const frame = (event) => "data: " + JSON.stringify(event) + "\n\n";
async function mainBot() {
  const { bots } = await (await request("/bots", { op: "list" })).json();
  return bots.find((b) => b.id === "main");
}
let job;
const provider = http.createServer(async (req, res) => {
  if (req.url === "/v1/models")
    return res.end(
      JSON.stringify({ models: [{ slug: "gpt-6.2-sol", visibility: "list" }] }),
    );
  if (req.url !== "/v1/responses" || !job) return res.writeHead(404).end();
  for await (const _ of req) {
  }
  const current = job;
  const { count, pace, status, word } = current;
  const part = frame({
    type: "response.output_text.delta",
    item_id: "a",
    delta: word,
  });
  res.writeHead(200, { "content-type": "text/event-stream" });
  current.start = performance.now();
  if (status === "cancelled") {
    current.held = res;
    if (!count) return res.flushHeaders();
  }
  if (pace) {
    for (let i = 0; i < count; i++) {
      res.write(part);
      await delay(pace);
    }
  } else res.write(part.repeat(count));
  if (status === "cancelled") return; // Hold the stream open until stopped.
  if (status === "error") {
    await delay(15);
    res.destroy();
  } else
    res.end(
      frame({
        type: "response.completed",
        response: { usage: { input_tokens: 2, output_tokens: count } },
      }),
    );
  current.finish = performance.now();
});

async function measure(bot, count, pace = 0, status = "done", word = "word ") {
  job = { count, pace, status, word };
  const id = randomUUID(),
    prompt = "Write a sample " + count,
    start = performance.now();
  const sent = await request("/send?conversation=main", {
    id,
    text: prompt,
    generation: bot.generation,
    identityRevision: bot.identity_revision,
  });
  assert.equal(sent.status, 202);
  let first,
    stopped = false;
  for (;;) {
    const {
      rows: [run],
    } = await db.query(
      "SELECT status, EXISTS(SELECT 1 FROM events WHERE run=$1 AND kind='text') AS begun FROM runs WHERE id=$1",
      [id],
    );
    if (run.begun) first ??= performance.now();
    if (
      status === "cancelled" &&
      !stopped &&
      job.held &&
      (!count || run.begun)
    ) {
      stopped = true;
      assert.equal(
        (await request("/cancelled?conversation=main", { id })).status,
        200,
      );
      if (!job.held.destroyed)
        await once(job.held, "close", { signal: AbortSignal.timeout(5000) });
    }
    if (
      !["queued", "running", "coordinating", "writing"].includes(run.status)
    ) {
      assert.equal(run.status, status);
      break;
    }
    assert(
      performance.now() - start < 30000,
      "Timed out waiting for the reply",
    );
    await delay(5);
  }
  const end = performance.now();
  const {
    rows: [result],
  } = await db.query(
    `SELECT count(*) FILTER (WHERE kind='text')::int AS rows,
            string_agg(value,'' ORDER BY seq) FILTER (WHERE kind='text') AS answer,
            (array_agg(kind ORDER BY seq DESC))[1] AS last
       FROM events WHERE run=$1 AND kind IN ('text','done','error','cancelled')`,
    [id],
  );
  assert.equal(first !== undefined, count > 0);
  assert.equal(result.last, status);
  const expected = word.repeat(count);
  if (!count) assert.equal(result.answer, null);
  else if (status === "cancelled") assert(expected.startsWith(result.answer));
  else assert.equal(result.answer, expected);
  // The sidebar uses the first 120 Unicode characters, even when they
  // fit in one write. Before any text, the prompt is still the preview.
  const preview = Array.from(result.answer ?? prompt)
    .slice(0, 120)
    .join("");
  assert.equal((await mainBot()).preview, preview);
  console.log({
    count,
    pace,
    status,
    rows: result.rows,
    chars: Array.from(result.answer ?? "").length,
    firstMs: first === undefined ? null : Math.round(first - job.start),
    tailMs: job.finish ? Math.round(end - job.finish) : null,
    totalMs: Math.round(end - start),
  });
}

provider.listen(0, "127.0.0.1");
await once(provider, "listening");
try {
  await start();
  await seed();
  const bot = await mainBot();
  assert.equal(bot.auth, "chatgpt");
  await measure(bot, 1);
  await measure(bot, 50, 10);
  for (const count of [200, 2000, 8000]) await measure(bot, count);
  await measure(bot, 2000, 0, "error");
  await measure(bot, 200, 0, "cancelled");
  await measure(bot, 0, 0, "cancelled");
  await measure(bot, 100, 0, "done", "a🌿");
  await measure(bot, 1);
} finally {
  await stop();
  provider.close();
  provider.closeAllConnections();
  rmSync(path, { recursive: true, force: true });
}
