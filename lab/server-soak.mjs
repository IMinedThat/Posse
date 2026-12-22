// Feed a disposable Linux workspace's one-use code on stdin. The test only
// reads scoped data and checks revocation. No account data goes to stdout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const base = "http://127.0.0.1:4319";
const rounds = Number(process.argv[2] || 120);
assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 16000);
const code = readFileSync(0, "utf8").trim().split("\n").at(-1);
assert.ok(/^owner-[\w-]{32}$/.test(code));
async function get(path, token, body, origin) {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      ...(origin ? { origin } : {}),
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await res.text();
  return { status: res.status, json: () => JSON.parse(result) };
}
const login = await get("/owner-login", code, {});
assert.equal(login.status, 200);
const token = login.json().owner;
assert.ok(/^[a-f0-9]{64}$/.test(token));
const durations = [];
let reconnects = 0;
const start = Date.now();
try {
  assert.equal((await get("/owner-login", code, {})).status, 401);
  assert.equal(
    (await get("/protocol", token, null, "https://other.invalid")).status,
    403,
  );
  const initial = (await get("/bots", token, { op: "list" })).json();
  assert.ok(initial.workspace && initial.bots.length);
  for (let i = 0; i < rounds; i++) {
    const t = Date.now();
    for (;;) {
      try {
        const [protocol, bots, counts, denied] = await Promise.all([
          get("/protocol", token),
          get("/bots", token, { op: "list" }),
          get("/tasks", token, { op: "counts" }),
          get("/bots", null, { op: "list" }),
        ]);
        assert.equal(denied.status, 401);
        assert.equal(protocol.status, 200);
        assert.equal(counts.status, 200);
        assert.equal(bots.status, 200);
        assert.equal(bots.json().workspace, initial.workspace);
        break;
      } catch (e) {
        if (!(e instanceof TypeError) || Date.now() - t > 25000) throw e;
        reconnects++;
        await delay(500);
      }
    }
    durations.push(Date.now() - t);
    if (i + 1 < rounds) await delay(1500);
  }
  durations.sort((a, b) => a - b);
  console.log({
    rounds,
    seconds: Math.round((Date.now() - start) / 1000),
    reconnects,
    p95ms: durations[Math.floor(0.95 * rounds)],
    maxms: durations.at(-1),
  });
} finally {
  assert.equal((await get("/owner-logout", token, {})).status, 200);
  assert.equal((await get("/protocol", token)).status, 401);
}
