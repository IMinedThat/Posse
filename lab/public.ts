import { fixture } from "./fixture.ts";
import { create } from "./adapter.ts";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
mkdirSync(".lab", { recursive: true });
for (const engine of ["codex", "hermes"] as const) {
  const f = await fixture();
  f.set("docs");
  let home: string | undefined;
  let agent: ReturnType<typeof create> | undefined;
  try {
    home = mkdtempSync(resolve(".lab/docs-"));
    agent = create(engine, home, f.base, { official: true }, () => {});
    await agent.open();
    await agent.send("Find the Responses API documentation.");
    console.log(engine, f.calls);
    assert.ok(f.calls.includes("docs discovered"));
    assert.ok(f.calls.includes("docs result"));
  } catch (e) {
    console.error(engine, e);
    process.exitCode = 1;
  } finally {
    try {
      await agent?.close();
    } finally {
      f.close();
      if (home) rmSync(home, { recursive: true, force: true });
    }
  }
}
