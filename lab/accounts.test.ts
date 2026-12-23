import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
test(
  "a ChatGPT sign-in made through Codex keeps working for every bot",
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
    const { clearBotAccount, credentials } =
      await import("../controller/accounts.ts");
    const { root } = await import("../controller/workspace.ts");
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const { chatgptModels, chatgptSignout, chatgptTurn } =
      await import("../controller/chatgpt.ts");
    // A stand-in, so no account is touched and no allowance is used.
    writeFileSync(
      dir + "/codex",
      `#!/bin/sh
set -eu
[ "$CODEX_HOME" = "$HOME" ]
[ -f "$HOME/Library/Keychains/login.keychain-db" ]
[ "$PWD" = "$HOME/work" ] || [ "$PWD" = "/private$HOME/work" ]
/usr/bin/grep -q keyring "$HOME/config.toml"
/usr/bin/grep -q 'shell_tool = false' "$HOME/config.toml"
case "$1" in
 login) test -f flag && echo 'Logged in using ChatGPT';;
 logout) /bin/rm -f flag;;
 app-server)
 read -r line
 echo '{"id":1,"result":{}}'
 read -r line;read -r line
 case "$line" in *model/list*)
  echo '{"id":2,"result":{"data":[{"model":"test"},{"model":"skip","hidden":true}],"nextCursor":"page-two"}}'
  read -r line
  echo "$line" | /usr/bin/grep -q '"cursor":"page-two"'
  echo '{"id":3,"result":{"data":[{"model":"test","isDefault":true},{"model":"another"}],"nextCursor":null}}'
  exit;;
 esac
 printf '%s' "$line" > start
 echo '{"id":2,"result":{"thread":{"id":"t"}}}'
 read -r line
 printf '%s' "$line" > turn
 echo '{"id":3,"result":{"turn":{"id":"u"}}}'
 echo '{"id":9,"method":"item/commandExecution/requestApproval","params":{}}'
 read -r line
 printf '%s' "$line" > refused
 if [ -f limit ];then
  echo '{"method":"turn/completed","params":{"turn":{"status":"failed","error":{"codexErrorInfo":"usageLimitExceeded"}}}}'
  exit
 fi
 echo '{"method":"item/started","params":{"item":{"type":"agentMessage","id":"a","phase":"commentary"}}}'
 echo '{"method":"item/agentMessage/delta","params":{"itemId":"a","delta":"Let me think."}}'
 echo '{"method":"item/started","params":{"item":{"type":"agentMessage","id":"b","phase":"final_answer"}}}'
 echo '{"method":"item/agentMessage/delta","params":{"itemId":"b","delta":"Hel"}}'
 echo '{"method":"item/agentMessage/delta","params":{"itemId":"b","delta":"lo"}}'
 echo '{"method":"item/completed","params":{"item":{"type":"agentMessage","id":"b","text":"Hello"}}}'
 echo '{"method":"thread/tokenUsage/updated","params":{"tokenUsage":{"total":{"inputTokens":9,"outputTokens":2,"cachedInputTokens":4}}}}'
 echo '{"method":"turn/completed","params":{"turn":{"status":"completed"}}}'
 read -r line || true;;
esac
`,
      { mode: 0o700 },
    );
    process.env.TEST_WORKSPACE = "0";
    const signed = async (bot: string) => (await credentials(bot)).subscription;
    assert.ok((await credentials("main")).canLogin);
    assert.equal(await signed("main"), false);

    // A login from when each bot had its own is kept, and serves every bot.
    const older = randomUUID(),
      other = randomUUID();
    for (const bot of [older, other])
      mkdirSync(root + "/account-" + bot + "/work", { recursive: true });
    writeFileSync(root + "/account-" + older + "/work/flag", "yes");
    assert.ok((await signed("main")) && (await signed(other)));
    assert.ok((await credentials("main")).codex);
    clearBotAccount(other);
    clearBotAccount(older);
    for (let i = 0; i < 100 && existsSync(root + "/account-" + other); i++)
      await delay(20);
    assert.ok(!existsSync(root + "/account-" + other));
    assert.ok(await signed("main"), "others still use a deleted bot's login");
    assert.deepEqual(
      (await chatgptModels()).map((m) => m.id),
      ["test", "another"],
    );

    const work = root + "/account-" + older + "/work/";
    const turn = async () => {
      const parts: string[] = [];
      const usage = await chatgptTurn(
        "test",
        [
          { role: "system", content: "You are Chief." },
          { role: "user", content: "One" },
          { role: "assistant", content: "Two" },
          { role: "user", content: "Three" },
        ],
        new AbortController().signal,
        (part) => parts.push(part),
      );
      return { parts, usage };
    };
    assert.deepEqual(await turn(), {
      parts: ["Hel", "lo"],
      usage: { input: 9, output: 2, cached: 4 },
    });
    const start = JSON.parse(readFileSync(work + "start", "utf8")).params;
    assert.equal(start.baseInstructions, "You are Chief.");
    assert.equal(start.approvalPolicy, "never");
    assert.equal(start.sandbox, "read-only");
    const [{ text }] = JSON.parse(readFileSync(work + "turn", "utf8")).params
      .input;
    assert.match(text, /"content":"One".*"content":"Two"/);
    assert.ok(text.endsWith("\nThree"));
    assert.ok(JSON.parse(readFileSync(work + "refused", "utf8")).error);
    writeFileSync(work + "limit", "");
    await assert.rejects(turn(), /reached your ChatGPT plan’s limit/);

    assert.equal(await chatgptSignout(), 200);
    assert.equal(await signed("main"), false);
    await assert.rejects(turn(), /signed out/);
  },
);
