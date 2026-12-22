import { execFileSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { loginItem } from "../controller/login.ts";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("login is opt-in, idempotent and does not replace another installation", () => {
  const home = mkdtempSync(join(tmpdir(), "posse-"));
  const app = "/Applications/A & B.app";
  try {
    assert.equal(loginItem(home, app).enabled, false);
    assert.equal(loginItem(home, app, true).enabled, true);
    if (process.platform === "darwin")
      execFileSync("/usr/bin/plutil", [
        "-lint",
        join(home, "Library/LaunchAgents/local.posse.desktop.plist"),
      ]);
    assert.match(
      readFileSync(
        join(home, "Library/LaunchAgents/local.posse.desktop.plist"),
        "utf8",
      ),
      /A &amp; B/,
    );
    assert.equal(loginItem(home, app, true).enabled, true);
    assert.throws(() => loginItem(home, "/another.app", false));
    assert.equal(loginItem(home, app, false).enabled, false);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});
