import { fixture } from "./fixture.ts";
import { create } from "./adapter.ts";
import { mkdtempSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
mkdirSync(".lab", { recursive: true });
for (const engine of ["codex", "hermes"] as const) {
  const f = await fixture();
  f.set("docs");
  const agent = create(
    engine,
    mkdtempSync(resolve(".lab/docs-")),
    f.base,
    { official: true },
    () => {},
  );
  try {
    await agent.open();
    await agent.send("Find the Responses API documentation.");
    console.log(engine, f.calls);
    assert.ok(f.calls.includes("docs discovered"));
    assert.ok(f.calls.includes("docs result"));
  } catch (e) {
    console.error(engine, e);
    process.exitCode = 1;
  } finally {
    await agent.close();
    f.close();
  }
}
