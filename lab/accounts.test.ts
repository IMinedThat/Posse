import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
test(
  "desktop launch flag, isolated Codex account, catalog and sign-out",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/account-");
    const env = process.env;
    process.env = {
      ...env,
      PATH: dir,
      PERSONAL_AI_DATA: dir,
      TEST_WORKSPACE: "1",
      TEST_RUN: randomUUID(),
    };
    t.after(() => {
      process.env = env;
      rmSync(dir, { recursive: true, force: true });
    });
    const { account, credentials, subscription, subscriptionModels } =
      await import("../controller/accounts.ts");
    writeFileSync(
      dir + "/codex",
      `#!/bin/sh
set -eu
[ "$CODEX_HOME" = "$HOME" ]
[ "$PWD" = "$HOME/work" ] || [ "$PWD" = "/private$HOME/work" ]
/usr/bin/grep -q keyring "$HOME/config.toml"
case "$1" in
 login) if [ "$#" = 1 ];then echo yes > flag;else test -f flag && echo 'Logged in using ChatGPT';fi;;
 logout) /bin/rm flag;;
 app-server)
 read -r line
 echo '{"id":1,"result":{}}'
 read -r line;read -r line
 echo '{"id":2,"result":{"data":[{"model":"test"},{"model":"skip","hidden":true}],"nextCursor":"page-two"}}'
 read -r line
 echo "$line" | /usr/bin/grep -q '"cursor":"page-two"'
 echo '{"id":3,"result":{"data":[{"model":"test"},{"model":"another"}],"nextCursor":null}}';;
 exec) /bin/cat >/dev/null
 echo '{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}'
 echo '{"type":"turn.completed"}';;
esac
`,
      { mode: 0o700 },
    );
    assert.equal(await account("main", "signin"), 400);
    process.env.TEST_WORKSPACE = "0";
    assert.ok((await credentials("main")).canLogin);
    assert.equal(await account("main", "signin"), 202);
    for (let i = 0; i < 50 && (await credentials("main")).signing; i++)
      await delay(20);
    assert.ok((await credentials("main")).subscription);
    assert.equal((await credentials("scout")).subscription, false);
    assert.deepEqual(await subscriptionModels("main"), ["another", "test"]);
    assert.equal(
      (await subscription("main", "test", [], new AbortController().signal))
        .text,
      "ok",
    );
    assert.equal(await account("main", "signout"), 200);
    assert.equal((await credentials("main")).subscription, false);
  },
);
