import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promote } from "../deploy/mac/promote.mjs";
import assert from "node:assert/strict";
const root = mkdtempSync(join(tmpdir(), "posse-pack-"));
function stage(version) {
  const folder = mkdtempSync(join(root, "stage-"));
  const bin = join(folder, "Posse.app/Contents/MacOS");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "launcher"), version);
  return folder;
}
try {
  const original = promote(root, stage("one"));
  const binary = join(original, "Contents/MacOS/launcher");
  assert.equal(readFileSync(binary, "utf8"), "one");
  assert.equal(promote(root, stage("two")), original);
  assert.deepEqual(readdirSync(root), ["current"]);
  assert.equal(readFileSync(binary, "utf8"), "two");
  const keep = join(root, "current/user-notes");
  writeFileSync(keep, "personal");
  const third = stage("three");
  assert.throws(() => promote(root, third), /unmanaged/);
  assert.equal(readFileSync(keep, "utf8"), "personal");
  assert.equal(readFileSync(binary, "utf8"), "two");
  const linked = join(root, "stage-linked");
  symlinkSync(third, linked);
  assert.throws(() => promote(root, linked), /Invalid/);
  // A build from before the rename is replaced, not left beside the new one.
  rmSync(join(root, "current"), { recursive: true });
  const older = join(root, "current");
  mkdirSync(join(older, "Any Bot.app/Contents/MacOS"), { recursive: true });
  writeFileSync(join(older, "Any Bot.app/Contents/MacOS/launcher"), "old");
  assert.throws(() => promote(root, stage("four")), /unmanaged/);
  writeFileSync(
    join(older, ".any-bot-build"),
    "Managed by deploy/package-mac.sh\n",
  );
  promote(root, stage("five"));
  assert.deepEqual(readdirSync(older).sort(), [".posse-build", "Posse.app"]);
  assert.equal(readFileSync(binary, "utf8"), "five");
  console.log(
    "Single build retention, unmanaged directory refusal and link rejection passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}

import { fingerprint } from "../deploy/mac/verify-payload.mjs";
const fixture = mkdtempSync(join(tmpdir(), "posse-payload-"));
try {
  for (const d of ["dist", "controller", "lab"]) mkdirSync(join(fixture, d));
  for (const name of [
    "dist/index.html",
    "controller/main.ts",
    "lab/adapter.ts",
    "lab/connectors.ts",
    "lab/contracts.ts",
    "lab/protocol.ts",
  ])
    writeFileSync(join(fixture, name), "sample");
  const expected = fingerprint(fixture);
  writeFileSync(join(fixture, "dist/index.html"), "changed");
  assert.notEqual(fingerprint(fixture), expected);
  symlinkSync(join(fixture, "controller/main.ts"), join(fixture, "dist/link"));
  assert.throws(() => fingerprint(fixture), /Unexpected link/);
  console.log("Historical payload drift and link detection passed");
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
