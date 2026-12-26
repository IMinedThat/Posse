import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { personalVault } from "../controller/personal-vault.ts";
import { vaultRequest } from "../controller/personal-vault-api.ts";

// A stand-in for the keychain with one file for each key, like the real one: exit
// 44 means there is no such key. The real one is never touched.
export const keychain = `#!/bin/sh
d="$0.keys"; mkdir -p "$d"
if [ "$1" = -i ];then
  read -r line
  name=$(printf '%s' "$line" | sed 's/.*-a "\\([^"]*\\)".*/\\1/')
  printf '%s' "$line" | sed 's/.*-w "\\([^"]*\\)".*/\\1/' > "$d/$name"
  exit
fi
[ -f "$d/$5" ] || exit 44
case "$1" in
  find-generic-password) cat "$d/$5";;
  delete-generic-password) rm "$d/$5";;
esac
`;
export function fixture() {
  const dir = mkdtempSync(resolve(".vault-test-"));
  const file = dir + "/vault.enc";
  const old = [process.env.TEST_WORKSPACE, process.env.TEST_KEYCHAIN];
  const program = dir + "/security";
  process.env.TEST_WORKSPACE = "1";
  process.env.TEST_KEYCHAIN = program;
  const become = (script) => writeFileSync(program, script, { mode: 0o700 });
  become(keychain);
  let time = Date.now();
  let asleep = 0;
  // The next start of Posse, with nothing in memory but the same disk.
  const start = () =>
    personalVault(
      file,
      () => time,
      () => Date.now() + asleep,
    );
  const vault = start();
  const bots = [
    { id: "one", name: "Robin" },
    { id: "two", name: "Finch" },
  ];
  return {
    dir,
    file,
    vault,
    bots,
    start,
    become,
    keys: () => {
      try {
        return readdirSync(program + ".keys");
      } catch {
        return [];
      }
    },
    keyFile: (name) => program + ".keys/" + name,
    advance(ms) {
      time += ms;
    },
    // Time that passes while nothing runs.
    sleep(ms) {
      asleep += ms;
    },
    call: (input) => vaultRequest(vault, async () => bots, input),
    close() {
      vault.lock();
      rmSync(dir, { recursive: true, force: true });
      ["TEST_WORKSPACE", "TEST_KEYCHAIN"].forEach((key, i) => {
        if (old[i] === undefined) delete process.env[key];
        else process.env[key] = old[i];
      });
    },
  };
}

export function requests(f) {
  return async (op, more = {}, status = 200) => {
    const r = await f.call({ op, ...more });
    assert.equal(r.status, status, op + ": " + JSON.stringify(r.body));
    return r.body;
  };
}

// Wait for the requested number of open questions, then read the first.
export function questions(approvals) {
  return async (count = 1) => {
    for (let i = 0; i < 200; i++) {
      const [open] = approvals.pending;
      if (open && approvals.pending.size >= count)
        return { id: open[0], ...open[1] };
      await new Promise((ok) => setTimeout(ok, 5));
    }
    assert.fail("Expected " + count + " questions, got " + approvals.pending.size);
  };
}
