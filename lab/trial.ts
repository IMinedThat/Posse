import { v1 } from "./fixtures-v1.ts";
import { fixture } from "./fixture.ts";
import type { Signal } from "./contracts.ts";
import { create, type Engine } from "./adapter.ts";
import {
  rmSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  appendFileSync,
} from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

mkdirSync(".lab", { recursive: true });
const engines: Engine[] = ["codex", "hermes"];
const labs = await Promise.all(
  engines.map(async (engine) => {
    const home = mkdtempSync(resolve(".lab/" + engine + "-"));
    const f = await fixture();
    const signals: Signal[] = [];
    const start = (connected: boolean | "local") =>
      create(
        engine,
        home,
        f.base,
        connected === "local"
          ? { local: true }
          : connected
            ? f.binding
            : undefined,
        (s) => {
          signals.push(s);
          appendFileSync(
            home + "/events.jsonl",
            JSON.stringify({ sequence: signals.length, engine, ...s }) + "\n",
            { mode: 0o600 },
          );
          console.log(engine, s);
        },
      );
    return { engine, home, f, signals, start, bot: start(true) };
  }),
);
async function test(l: (typeof labs)[number], id: string) {
  const { engine, home, f, signals, start } = l;
  const expected = v1[engine];
  assert.deepEqual(signals.at(-1), { kind: "done", value: expected.completed });
  const denied = await fetch(f.binding.url, {
    method: "POST",
    body: "{}",
    headers: { authorization: "Bearer wrong" },
  });
  assert.equal(denied.status, 401);
  assert.ok(signals.filter((s) => s.kind === "text").length >= 2);
  f.set("tool");
  await l.bot.send("Read the note.");
  assert.ok(f.calls.includes("tools/call"));
  assert.ok(
    signals.some((s) => s.kind === "tool" && s.value === expected.tool),
  );
  await l.bot.close();
  const before = f.calls.length;
  l.bot = start(false);
  await l.bot.open(id);
  await l.bot.send("What was my flower?");
  const after = f.calls.slice(before);
  assert.ok(after.some((c) => c.includes("no notes history")));
  assert.ok(!after.some((c) => c.includes("read_note") || c === "tools/list"));
  f.set("approval");
  await l.bot.send("Request approval to write a file.");
  assert.ok(
    signals.some((s) => s.kind === "approval" && s.value === expected.approval),
  );
  assert.ok(!existsSync(home + "/work/example.txt"));
  const ready = f.hold();
  const active = l.bot.send("Wait.");
  await Promise.race([ready, active]);
  await l.bot.cancel();
  await active;
  assert.deepEqual(signals.at(-1), {
    kind: "cancelled",
    value: expected.cancelled,
  });
  f.set("error");
  await l.bot.send("Error test");
  assert.equal(signals.at(-1)?.kind, "error");
  await l.bot.close();
  l.bot = start("local");
  await l.bot.open();
  f.set("tool");
  await l.bot.send("Read the offline note.");
  assert.ok(
    f.calls.includes("stdio receipt"),
    engine + " missing local MCP receipt",
  );
  console.log(engine, "checks complete");
}
try {
  for (const [i, l] of labs.entries()) {
    const response = await fetch(l.f.binding.url, {
      method: "POST",
      body: "{}",
      headers: { authorization: "Bearer " + labs[1 - i].f.binding.token },
    });
    assert.equal(response.status, 401);
  }
  const sessions = await Promise.all(labs.map((l) => l.bot.open()));
  // Wait for both engines to reach inference before releasing either one.
  const holds = labs.map((l) => l.f.hold());
  const active = labs.map((l) => l.bot.send("Wait for cancellation."));
  const timeout = setTimeout(() => {
    for (const l of labs) l.f.close();
  }, 20000);
  try {
    await Promise.all(
      holds.map((ready, i) =>
        Promise.race([
          ready,
          active[i].then(() => {
            throw Error("Turn closed before barrier");
          }),
        ]),
      ),
    );
  } finally {
    clearTimeout(timeout);
  }
  await Promise.all(labs.map((l) => l.bot.cancel()));
  await Promise.all(active);
  for (const l of labs) assert.equal(l.signals.at(-1)?.kind, "cancelled");
  console.log("Both engines reached inference concurrently");
  if (process.env.LOCAL_MODEL) {
    for (const l of labs) l.f.set("model");
    await Promise.all(
      labs.map((l) => l.bot.send("Which city is the capital of Italy?")),
    );
    for (const l of labs)
      assert.match(
        l.signals
          .filter((s) => s.kind === "text")
          .map((s) => s.value)
          .join(""),
        /rome/i,
      );
  }
  for (const l of labs) l.f.set("reply");
  const results = await Promise.allSettled(
    labs.map(async (l, i) => {
      await l.bot.send("Remember marigold.");
      await test(l, sessions[i]);
    }),
  );
  for (const r of results)
    if (r.status === "rejected") {
      console.error(r.reason);
      process.exitCode = 1;
    }
} finally {
  await Promise.all(
    labs.map(async (l) => {
      await l.bot.close();
      l.f.close();
      rmSync(l.home, { recursive: true, force: true });
    }),
  );
}
