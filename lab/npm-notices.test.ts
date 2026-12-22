import { execFileSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
// @ts-ignore the release script runs in plain Node
import { runtime, inventory, verifyTerms } from "../deploy/mac/npm-notices.mjs";

const pkg = { version: "1.0.0", license: "MIT", integrity: "fixture" };
test("Mac runtime follows required peers and compatible optional packages only", () => {
  const lock = {
    "node_modules/app": {
      ...pkg,
      dependencies: { db: "1" },
      optionalDependencies: { linux: "1", mac: "1" },
    },
    "node_modules/db": { ...pkg, peerDependencies: { app: "1", peer: "1" } },
    "node_modules/peer": pkg,
    "node_modules/mac": { ...pkg, os: ["darwin"], cpu: ["arm64"] },
    "node_modules/linux": { ...pkg, os: ["linux"] },
    "node_modules/dev": pkg,
  };
  assert.deepEqual(runtime(lock, ["app"]), ["app", "db", "mac", "peer"]);
  assert.throws(
    () => runtime({ ...lock, "node_modules/peer": undefined }, ["app"]),
    /Missing locked/,
  );
  assert.throws(
    () =>
      runtime({ ...lock, "node_modules/db/node_modules/other": pkg }, ["app"]),
    /nested/,
  );
});
test("Runtime review detects omitted, modified and extra packages and notice files", () => {
  const dir = mkdtempSync(join(tmpdir(), "posse-npm-"));
  const lock = { "node_modules/pgpass": pkg };
  const inspect = () => inventory(dir, lock, ["pgpass"]);
  try {
    assert.throws(inspect, /missing: pgpass/);
    const root = join(dir, "pgpass");
    mkdirSync(root);
    const manifest = join(root, "package.json");
    writeFileSync(manifest, JSON.stringify({ ...pkg, name: "pgpass" }));
    writeFileSync(join(root, "README.md"), "Intro\n## License\nTerms");
    writeFileSync(join(root, "NOTICE"), "Special attribution");
    const notices = inspect()[0].notices;
    assert.equal(notices[1].text, "Terms");
    const hashes = Object.fromEntries(
      notices.map((n: { file: string; sha256: string }) => [n.file, n.sha256]),
    );
    verifyTerms(inspect(), hashes);
    writeFileSync(join(root, "NOTICE"), "Changed");
    assert.throws(() => verifyTerms(inspect(), hashes), /changed notice/);
    rmSync(join(root, "NOTICE"));
    assert.throws(
      () => verifyTerms(inspect(), hashes),
      /Missing packaged notice/,
    );
    writeFileSync(
      manifest,
      JSON.stringify({ ...pkg, name: "pgpass", version: "2" }),
    );
    assert.throws(inspect, /metadata mismatch/);
    mkdirSync(join(dir, "extra"));
    assert.throws(inspect, /extra: extra/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(
  "Mac native scan checks extensionless executables and rejects a missing native launcher",
  { skip: process.platform !== "darwin" || process.arch !== "arm64" },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "posse-native-review-"));
    const launcher = join(dir, "Contents/MacOS/launcher");
    const scan = () =>
      execFileSync("python3", ["-I", "lab/mac-native.py", "--check", dir], {
        encoding: "utf8",
        stdio: "pipe",
      });
    try {
      mkdirSync(join(dir, "Contents/MacOS"), { recursive: true });
      const plist = join(dir, "Contents/Info.plist");
      const setMinimum = (value: string) =>
        writeFileSync(
          plist,
          `<plist version="1.0"><dict><key>LSMinimumSystemVersion</key><string>${value}</string></dict></plist>`,
        );
      const compile = (output: string, version: string) =>
        execFileSync(
          "/usr/bin/clang",
          [
            "-target",
            "arm64-apple-macosx" + version,
            "-x",
            "c",
            "-",
            "-o",
            output,
          ],
          { input: "int main(void) { return 0; }", stdio: "pipe" },
        );
      compile(launcher, "15.0");
      copyFileSync(launcher, join(dir, "tool"));
      setMinimum("14.0");
      assert.throws(scan, /Expected LSMinimumSystemVersion/);
      setMinimum("15.0");
      assert.match(scan(), /Inspected 2 native binaries/);
      compile(join(dir, "tool"), "15.1");
      assert.throws(scan, (error: unknown) =>
        String((error as { stdout: string }).stdout).includes(
          "Requires macOS 15.1 tool",
        ),
      );
      rmSync(launcher);
      writeFileSync(launcher, "placeholder");
      assert.throws(scan, /Missing native launcher/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
