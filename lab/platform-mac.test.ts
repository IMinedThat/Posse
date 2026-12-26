import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "posse-mock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const name of [
    "cut",
    "grep",
    "mktemp",
    "mkdir",
    "dirname",
    "rm",
    "cp",
  ]) {
    const path = "/usr/bin/" + name;
    symlinkSync(existsSync(path) ? path : "/bin/" + name, join(bin, name));
  }
  const stub = (name: string, script = ":") =>
    writeFileSync(join(bin, name), "#!/bin/bash\nset -eu\n" + script + "\n", {
      mode: 0o700,
    });
  const run = (script: string, env = {}, ...args: string[]) =>
    spawnSync(
      "/bin/bash",
      ["-c", script, root + "/deploy/release/test.sh", ...args],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 5000,
        env: { PATH: bin, TMPDIR: root, ...env },
      },
    );
  mkdirSync(join(root, "deploy/release"), { recursive: true });
  return { root, stub, run };
}

function installer(t: TestContext) {
  const { root, stub, run } = fixture(t);
  const into = join(root, "My Apps [test]");
  const app = join(into, "Posse.app");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "version"), "old");
  stub("uname", "if [[ $1 == -s ]]; then echo Darwin; else echo arm64; fi");
  stub("sw_vers", "echo 15.0");
  stub("ps", 'echo "$PROCESSES"');
  for (const name of ["curl", "hdiutil", "shasum", "codesign"]) stub(name);
  stub("ditto", 'mkdir "$2"; echo -n new > "$2/version"');
  stub(
    "mv",
    `
    if [[ $2 == "$POSSE_INTO/Posse.app" && $(<"$1/version") == new && $FAIL == yes ]]; then exit 1; fi
    exec /bin/mv "$@"`,
  );
  const script = readFileSync("deploy/mac/get.sh", "utf8").replace(
    "/bin/ps",
    "ps",
  );
  return {
    app,
    version: () => readFileSync(join(app, "version"), "utf8"),
    install: (processes = "", fail = "no") =>
      run(script, {
        POSSE_INTO: into,
        POSSE_FROM: "mock",
        PROCESSES: processes,
        FAIL: fail,
      }),
  };
}

test("Mac update distinguishes the running executable from process arguments", (t) => {
  const { app, install, version } = installer(t);
  const executable = app + "/Contents/MacOS/personal-ai";
  assert.match(install(executable + " --test").stderr, /Quit Posse/);
  assert.equal(version(), "old");
  const result = install("grep -qF " + executable);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(version(), "new");
});

test("Mac update restores the previous app if moving the staged copy fails", (t) => {
  const { install, version } = installer(t);
  assert.notEqual(install("", "yes").status, 0);
  assert.equal(version(), "old");
  assert.equal(install().status, 0);
  assert.equal(version(), "new");
});

test("Mac installer checks the current bundle and rejects incomplete legacy runtimes", (t) => {
  const { root, stub, run } = fixture(t);
  for (const name of ["node", "xcrun", "spctl", "pkgutil"]) stub(name);
  stub("productbuild", "echo packaged");
  stub("PlistBuddy", "echo 1");
  stub("codesign", 'echo "Authority=Developer ID Application: Example"');
  stub(
    "python3",
    `case "$2" in
    */models.py) echo "review $2";;
    */python-notices.py) echo "review $2"; exit 1;;
    *) echo "$2";;
  esac`,
  );
  // Keep the mock ahead of runner-provided Python shell functions and shims.
  const script = readFileSync("deploy/release/installer.sh", "utf8")
    .replace("/usr/libexec/PlistBuddy", "PlistBuddy")
    .replaceAll("python3 -I ", '"$TMPDIR/bin/python3" -I ');
  const app = join(root, "Posse.app");
  const res = join(app, "Contents/Resources");
  mkdirSync(res, { recursive: true });
  const pack = () => run(script, {}, app, "Developer ID Installer: Example");
  const current = pack();
  assert.equal(current.status, 0, current.stdout + current.stderr);
  assert.match(current.stdout, /tools.py[\s\S]*packaged/);
  for (const dir of ["models", "python", ".lab/model", ".lab/env"]) {
    mkdirSync(join(res, dir), { recursive: true });
    const incomplete = pack();
    assert.notEqual(incomplete.status, 0);
    assert.match(
      incomplete.stdout,
      /review .*models.py\nreview .*python-notices.py/,
    );
    assert.doesNotMatch(incomplete.stdout, /packaged/);
    rmSync(join(res, dir), { recursive: true });
  }
});

test("Mac bundle stages the Bloub notice at the path promised in NOTICE", (t) => {
  const { root, run } = fixture(t);
  const file = "third-party/bloub.txt";
  for (const dir of [
    "public/third-party",
    "dist/third-party",
    "res/third-party",
    "controller",
  ])
    mkdirSync(join(root, dir), { recursive: true });
  for (const dir of ["public", "dist"])
    writeFileSync(join(root, dir, file), "terms");
  writeFileSync(join(root, "package.json"), "{}");
  const script = readFileSync("deploy/package-mac.sh", "utf8");
  const staging = script.slice(
    script.indexOf("cp -R controller"),
    script.indexOf('mkdir -p "$res/computers"'),
  );
  const result = run("set -eu\n" + staging, { res: join(root, "res") });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, "res", file), "utf8"), "terms");
});

test("current Mac dependency checks do not require the historical local runtime", () => {
  const section = readFileSync("docs/release-operations.md", "utf8").split(
    "## Mac dependency verification",
  )[1];
  const current = section.split("```")[1];
  assert.match(current, /rust-notices.mjs --verify/);
  assert.doesNotMatch(current, /models.py|python-notices.py/);
  assert.match(section, /models.py --verify/);
  assert.match(section, /lab\/python-notices.py/);
});

test("feed inspection cleans up a failed attach and never removes a mounted disk", async (t) => {
  const { root } = fixture(t);
  const script = readFileSync("deploy/release/sign-feed.mjs", "utf8");
  const inspect = script.slice(
    script.indexOf("const disk ="),
    script.indexOf("const message ="),
  );
  const calls: string[] = [];
  const simulate = (failure: string) => {
    calls.length = 0;
    const execFileSync = (_: string, [op]: string[]) => {
      calls.push(op);
      if (op === failure || op === "--verify") throw Error(op);
    };
    return Function(
      "fs",
      "join",
      "tmpdir",
      "execFileSync",
      "dmg",
      `
      const {mkdtempSync, rmSync, rmdirSync} = fs;
      return (async () => { ${inspect} })();`,
    )(
      { mkdtempSync, rmSync, rmdirSync },
      join,
      () => root,
      execFileSync,
      "mock.dmg",
    );
  };
  await assert.rejects(simulate("attach"), /attach/);
  assert.deepEqual(calls, ["attach"]);
  assert.ok(!readdirSync(root).some((name) => name.startsWith("posse-sign-")));
  await assert.rejects(simulate("--verify"), /--verify/);
  assert.deepEqual(calls, ["attach", "--verify", "detach"]);
  await assert.rejects(simulate("detach"), /detach/);
  assert.ok(readdirSync(root).some((name) => name.startsWith("posse-sign-")));
});

// A nil bitmap context cannot reliably be forced in AppKit. Keep the saved
// graphics state free of fallible exits, including in headless CI.
test("icon drawing cannot return early with a saved graphics state", () => {
  const source = readFileSync("src-tauri/src/point/under.rs", "utf8");
  const saved = source.match(
    /saveGraphicsState\b([\s\S]*?)restoreGraphicsState\b/,
  );
  assert.ok(saved);
  assert.match(saved[1], /drawInRect/);
  assert.doesNotMatch(saved[1], /\?|\breturn\b/);
});
