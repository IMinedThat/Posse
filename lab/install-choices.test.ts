import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "posse-install-"));
  const run = (script: string, env: Record<string, string> = {}) =>
    execFileSync(
      "/bin/sh",
      [
        "-ec",
        '. "$1"; release=state; ' + script,
        "sh",
        resolve("deploy/choices.sh"),
      ],
      {
        cwd: dir,
        encoding: "utf8",
        stdio: "pipe",
        env: { PATH: "/bin:/usr/bin", ...env },
      },
    ).trim();
  mkdirSync(join(dir, "state"));
  return {
    dir,
    run,
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test(
  "Interrupted model and engine choices survive a retry and allow explicit overrides",
  { skip: process.platform === "win32" },
  () => {
    const { dir, run, close } = setup();
    try {
      const pending = join(dir, "state/setup");
      run("initial_choices install", {
        POSSE_MODEL: "large",
        POSSE_ENGINES: "all",
      });
      mkdirSync(join(dir, ".lab/models"), { recursive: true });
      writeFileSync(join(dir, ".lab/models/qwen.gguf"), "fixture");
      run("initial_choices install");
      assert.equal(readFileSync(pending, "utf8"), "large all\n");
      run("initial_choices", { POSSE_MODEL: "small" });
      assert.equal(readFileSync(pending, "utf8"), "small all\n");
      assert.throws(
        () => run("initial_choices", { POSSE_ENGINES: "unknown" }),
        /POSSE_ENGINES/,
      );
      writeFileSync(pending, "small invalid\n");
      assert.throws(() => run("initial_choices"), /POSSE_ENGINES/);
      run("initial_choices", { PAI_OFFLINE: "1" });
      writeFileSync(join(dir, "state/current"), "pinned");
      run("initial_choices");
      assert.equal(readFileSync(pending, "utf8"), "small invalid\n");
    } finally {
      close();
    }
  },
);

test(
  "Fresh automatic model sizing stays separate from a manual start",
  { skip: process.platform === "win32" },
  () => {
    const { dir, run, close } = setup();
    try {
      const check = (memory: number, action: string) => {
        rmSync(join(dir, "state/setup"), { force: true });
        run("awk(){ echo " + memory + "; }; initial_choices " + action);
        return readFileSync(join(dir, "state/setup"), "utf8").trim();
      };
      assert.equal(check(3999999, "install"), "small core");
      assert.equal(check(4000000, "install"), "large core");
      assert.equal(check(4000000, ""), "small core");
    } finally {
      close();
    }
  },
);

test(
  "An update keeps optional engines and refuses ambiguous or unavailable detection",
  { skip: process.platform === "win32" },
  () => {
    const { dir, run, close } = setup();
    try {
      const script =
        'compose(){ shift 6; PATH="$PWD" /bin/sh "$@"; }; update_engines; echo "$POSSE_ENGINES"';
      assert.match(run(script), /\ncore$/);
      for (const tool of ["claude", "gemini", "opencode"]) {
        writeFileSync(join(dir, tool), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
        if (tool !== "opencode")
          assert.throws(() => run(script), /Partial engine set/);
      }
      assert.match(run(script), /\nall$/);
      assert.match(run(script, { POSSE_ENGINES: "core" }), /\ncore$/);
      assert.throws(() => run("compose(){ return 1; }; update_engines"));
      assert.throws(
        () => run("compose(){ echo unexpected; }; update_engines"),
        /Could not verify/,
      );
    } finally {
      close();
    }
  },
);

test("port isolation advice follows the Docker server, including unknown versions", () => {
  const { run, close } = setup();
  try {
    const script = 'docker(){ echo "$SERVER"; }; warn_port_publishing 2>&1';
    for (const SERVER of ["27.5.1", "unknown", ""])
      assert.match(run(script, { SERVER }), /Engine 28/);
    for (const SERVER of ["28.0.0", "29.0.0-ce"])
      assert.equal(run(script, { SERVER }), "");
  } finally {
    close();
  }
});
