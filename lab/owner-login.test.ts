import {
  issueOwnerCode,
  consumeOwnerCode,
  browserSession,
  browserAuthorized,
  browserLogout,
} from "../controller/owner-login.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("owner entry is one use, superseded by a new code, expires and stores no raw code", () => {
  const root = mkdtempSync(join(tmpdir(), "posse-auth-"));
  try {
    const old = issueOwnerCode(root, 0),
      code = issueOwnerCode(root, 100);
    assert.ok(!readFileSync(join(root, "owner-login"), "utf8").includes(code));
    assert.equal(consumeOwnerCode(root, old, 200), false);
    assert.equal(consumeOwnerCode(root, code, 300099), true);
    assert.equal(consumeOwnerCode(root, code, 300099), false);
    assert.equal(
      consumeOwnerCode(root, issueOwnerCode(root, 0), 300000),
      false,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("browser credentials expire independently and logout takes effect immediately", () => {
  const root = mkdtempSync(join(tmpdir(), "posse-session-"));
  try {
    const first = browserSession(root, 0),
      second = browserSession(root, 5);
    assert.equal(browserAuthorized(root, first, 30), true);
    browserLogout(root, first);
    assert.equal(browserAuthorized(root, first, 40), false);
    assert.equal(browserAuthorized(root, second, 86400000), true);
    assert.equal(browserAuthorized(root, second, 86400005), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
