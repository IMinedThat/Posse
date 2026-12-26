import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Invalid selections must fail before building pages or starting a workspace.
for (const [suite, only, ...args] of [
  ["onboarding", "chatgpt,missing-case"],
  ["teach", "missing-case"],
  ["sidebar", "missing-case"],
  ["mail-editor", "", "missing-case"],
  ["mail-composer", "", "missing-case"],
  ["perf-mac", "", "--profile", "--only", "idle,missing-case"],
]) {
  test(suite + " rejects an unknown case", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "lab-selection-"));
    t.after(() => rmSync(cwd, { force: true, recursive: true }));
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, suite + ".mjs"), ...args],
      {
        cwd,
        env: { PATH: process.env.PATH, ONLY: only },
        encoding: "utf8",
        timeout: 15000,
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Unknown .*missing-case/);
  });
}
