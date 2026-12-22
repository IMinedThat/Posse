import { fixture } from "./fixture.ts";
import { create } from "./adapter.ts";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import type { Signal } from "./contracts.ts";
mkdirSync(".lab", { recursive: true });
const home = mkdtempSync(resolve(".lab/arch-"));
const f = await fixture();
const signals: Signal[] = [];
const start = () =>
  create("codex", home, f.base, f.binding, (s) => signals.push(s));
let bot = start();
try {
  const id = await bot.open();
  await bot.send("Remember marigold.");
  assert.equal(signals.at(-1)?.kind, "done");
  await bot.close();
  bot = start();
  await bot.open(id);
  f.set("tool");
  await bot.send("Read note.");
  assert.ok(f.calls.includes("tools/call"));
  assert.ok(f.calls.some((c) => c.includes("history")));
  assert.ok(signals.some((s) => s.kind === "tool"));
  console.log(
    process.platform,
    process.arch,
    "Codex streamed, resumed and invoked MCP",
  );
} finally {
  await bot.close();
  f.close();
  rmSync(home, { recursive: true, force: true });
}
