// node --import tsx lab/events-backpressure.mjs
// Measure the HTTP response queue with a simulated 2 ms database page.
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { eventPageSize, streamEvents } from "../controller/news.ts";

async function measure(n, len, mode, after = -1) {
  const value = "a".repeat(len);
  let queries = 0,
    peak = 0,
    blocked = 0,
    sent = 0,
    bytes = 0,
    received = 0;
  let synced = false;
  async function page(cursor) {
    queries++;
    await sleep(2);
    const start = Math.max(0, cursor);
    const rows = Array.from(
      { length: Math.min(eventPageSize, n - start) },
      (_, i) => ({
        seq: start + i + 1,
        run: "00000000-0000-0000-0000-000000000000",
        kind: "text",
        value,
        created: null,
        source: null,
      }),
    );
    return { rows };
  }
  const settled = Promise.withResolvers();
  const server = http.createServer((req, res) => {
    const write = res.write.bind(res);
    res.write = (frame) => {
      const ok = write(frame);
      if (!ok) blocked++;
      peak = Math.max(peak, res.writableLength);
      if (frame.startsWith("id: ")) sent++;
      return ok;
    };
    streamEvents(
      res,
      "test",
      after,
      () => true,
      page,
      () => {},
    ).then(settled.resolve, settled.reject);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const start = performance.now();
  const client = http.get({
    host: "127.0.0.1",
    port: server.address().port,
    path: "/events",
    agent: false,
  });
  const timeout = setTimeout(
    () => settled.reject(Error("stream timed out")),
    15000,
  );
  try {
    const [res] = await once(client, "response");
    const paused = mode === "drop" || mode === "slow";
    if (paused) res.pause();
    let rest = "";
    res.setEncoding("utf8");
    res.on("data", (data) => {
      bytes += data.length;
      const frames = (rest + data).split("\n\n");
      rest = frames.pop();
      for (const frame of frames) {
        if (frame.startsWith("id: ")) {
          const id = Number(frame.split("\n")[0].slice(4));
          assert.equal(id, Math.max(0, after) + ++received);
          if (mode === "interrupt" && received === 337) return res.destroy();
        }
        if (frame === 'data: {"kind":"synced"}') {
          synced = true;
          return res.destroy();
        }
      }
    });
    if (paused) {
      await sleep(600);
      if (mode === "drop") res.destroy();
      else res.resume();
    }
    await settled.promise;
  } finally {
    clearTimeout(timeout);
    client.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
  if (mode === "interrupt") assert.equal(received, 337);
  else if (mode !== "drop") {
    assert.ok(synced);
    assert.equal(received, n - Math.max(0, after));
  }
  const ms = Math.round(performance.now() - start);
  console.log(
    JSON.stringify({
      n,
      len,
      mode,
      queries,
      peak,
      blocked,
      sent,
      received,
      bytes,
      ms,
    }),
  );
  return received;
}

for (const [n, len] of [
  [200, 512],
  [40000, 512],
  [12000, 2048],
]) {
  for (const mode of ["fast", "drop", "slow"]) await measure(n, len, mode);
}
await measure(24, 128 * 1024, "fast");
const last = await measure(1000, 512, "interrupt");
await measure(1000, 512, "resume", last);
