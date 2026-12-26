import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("container startup passes only the requested push credential across the environment reset", (t) => {
  const root = mkdtempSync(join(tmpdir(), "posse-start-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stub = (name: string, script: string) =>
    writeFileSync(join(root, name), "#!/bin/sh\nset -eu\n" + script + "\n", {
      mode: 0o700,
    });
  // Simulate setpriv's reset without privileges. The database copy is unrelated.
  stub(
    "setpriv",
    `
    [ "$1 $2 $3 $4" = "--reuid=node --regid=node --init-groups --reset-env" ]
    case "$*" in *fixture-*) exit 42;; esac
    shift 4
    if [ "$1" = sh ]; then exit 0; fi
    exec env -i PATH="$PATH" "$@"
  `,
  );
  stub(
    "node",
    `
    [ "$*" = "--import tsx controller/worker.ts" ]
    [ -z "\${UNRELATED:-}" ]
    [ "$PERSONAL_AI_DATABASE" = container ]
    printf "%s/%s" "$PAI_EXPO_PUSH" "\${PAI_EXPO_ACCESS_TOKEN:-}"
  `,
  );
  writeFileSync(join(root, "database_password"), "sample");
  const script = readFileSync("deploy/start.sh", "utf8")
    .replaceAll("/run/secrets/", "./")
    .replaceAll("/usr/local/bin:/usr/bin:/bin", '"$PATH"');
  function run(enabled: string, value: string) {
    const result = spawnSync("/bin/sh", ["-c", script], {
      cwd: root,
      encoding: "utf8",
      timeout: 5000,
      env: {
        PATH: root + ":/usr/bin:/bin",
        UNRELATED: "drop",
        PAI_EXPO_PUSH: enabled,
        PAI_EXPO_ACCESS_TOKEN: value,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  assert.equal(run("1", ""), "1/");
  assert.equal(run("1", "fixture-env"), "1/fixture-env");
  assert.equal(run("0", "fixture-env"), "0/");
  writeFileSync(join(root, "expo_access_token"), "fixture-file\n");
  assert.equal(run("1", "fixture-env"), "1/fixture-file");
  assert.equal(run("0", "fixture-env"), "0/");
});
