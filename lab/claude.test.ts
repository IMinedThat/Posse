import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import type { Message } from "../controller/inference.ts";
test(
  "a Claude plan is only reached through the person's own Claude Code",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/claude-test-");
    const env = process.env;
    process.env = {
      ...env,
      PATH: dir,
      HOME: dir,
      PERSONAL_AI_DATA: dir,
      TEST_WORKSPACE: "1",
      TEST_RUN: randomUUID(),
      ANTHROPIC_API_KEY: "must-not-be-used",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
    };
    t.after(() => {
      process.env = env;
      rmSync(dir, { recursive: true, force: true });
    });
    // A stand-in, so no account is touched and no allowance is used.
    writeFileSync(
      dir + "/claude",
      `#!/bin/sh
set -eu
[ -z "\${ANTHROPIC_API_KEY:-}\${ANTHROPIC_BASE_URL:-}" ]
if [ "$1" = auth ];then
 case "$2" in
  status) if [ -f "$HOME/flag" ];then /bin/cat "$HOME/flag";else echo '{"loggedIn":false}';exit 1;fi;;
  login) if [ -f "$HOME/refuse" ];then exit 1;fi; echo '{"loggedIn":true,"authMethod":"claude.ai","email":"private@example.com","subscriptionType":"pro"}' > "$HOME/flag";;
  *) exit 9;;
 esac
 exit
fi
[ -z "$(/bin/ls -A .)" ]
pwd > "$HOME/folder"
for a in "$@";do echo "[$a]";done > "$HOME/args"
read -r line
case "$line" in *control_request*)
 echo '{"type":"control_response","response":{"response":{"models":[{"value":"default","resolvedModel":"claude-opus-5-6"},{"value":"haiku","resolvedModel":"claude-haiku-5-5","description":"Haiku 5.5 · Fastest"},{"value":"opus","resolvedModel":"claude-opus-5-6","description":"Opus 5.6 · For complex work · 1M"},{"value":"claude-opus-5-5","resolvedModel":"claude-opus-5-5","displayName":"Opus 5.5","description":"For complex work","overflow":true,"supportedEffortLevels":["low","high","Not a level"]},{"value":"odd","resolvedModel":"o","displayName":"Odd","description":"Something else"},{"value":"bad id"}]}}}'
 exit;;
esac
printf '%s' "$line" > "$HOME/prompt"
/bin/cat > /dev/null
if [ -f "$HOME/limit" ];then
 echo '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1800000000}}'
 echo '{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"limit"}'
 exit 1
fi
for a in "$@";do case "$a" in *.json)
 /bin/cat "$a" > "$HOME/connection"
 echo '{"type":"stream_event","event":{"type":"message_start"}}'
 echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Looking."}}}'
 echo '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use","name":"mcp__posse__notes_find"}}}'
 echo '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use","name":"WebSearch"}}}'
 echo '{"type":"stream_event","event":{"type":"message_start"}}';;
esac;done
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hidden"}}}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"lo"}}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Hello","usage":{"input_tokens":3,"cache_read_input_tokens":4,"cache_creation_input_tokens":5,"output_tokens":2}}'
`,
      { mode: 0o700 },
    );
    const {
      claudeModels,
      claudeSignout,
      exactClaude,
      keepClaude,
      claudeSignin,
      claudeStatus,
      claudeTurn,
      dismiss,
      expect,
    } = await import("../controller/claude.ts");
    const { credentials } = await import("../controller/accounts.ts");
    const off = {
      claude: false,
      claudeFound: false,
      claudePlan: "",
      claudeInstalled: true,
      claudeSigning: false,
      claudeFailed: false,
    };
    // Test workspaces never look at the person's account.
    assert.deepEqual(await claudeStatus(), { ...off, claudeInstalled: false });
    assert.equal(await claudeSignin(), 400);
    process.env.TEST_WORKSPACE = "0";
    assert.deepEqual(await claudeStatus(), off);
    await assert.rejects(claudeModels());

    const settle = async () => {
      for (let i = 0; i < 100 && (await claudeStatus()).claudeSigning; i++)
        await delay(20);
      return claudeStatus();
    };
    writeFileSync(dir + "/refuse", "");
    assert.equal(await claudeSignin(), 202);
    assert.deepEqual(await settle(), { ...off, claudeFailed: true });
    rmSync(dir + "/refuse");
    assert.equal(await claudeSignin(), 202);
    const on = { ...off, claude: true, claudeFound: true, claudePlan: "Pro" };
    assert.deepEqual(await settle(), on);
    // Disconnecting leaves Claude Code signed in, and Posse asks again first.
    assert.equal(claudeSignout(), 200);
    assert.deepEqual(await claudeStatus(), { ...on, claude: false });
    await assert.rejects(claudeModels());
    assert.equal(await claudeSignin(), 200);
    assert.deepEqual(await claudeStatus(), on);
    // Someone who says no isn't overruled when Posse starts again.
    claudeSignout();
    keepClaude();
    assert.equal((await claudeStatus()).claude, false);
    await claudeSignin();
    // The page learns that someone is signed in, never who.
    assert.ok(!JSON.stringify(await credentials("main")).includes("private"));
    assert.deepEqual(await claudeModels(), [
      {
        id: "claude-opus-5-6",
        name: "Claude Opus 5.6",
        about: "For complex work · 1M",
      },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", about: "Fastest" },
      // Newer versions of Claude Code keep the name apart from the note, and
      // say how long a model can think and whether there is a newer one.
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        about: "For complex work",
        efforts: ["low", "high"],
        older: true,
      },
      { id: "odd", about: "Something else" },
    ]);
    assert.equal(await exactClaude("opus"), "claude-opus-5-6");

    const turn = async (extras = {}, images?: object[]) => {
      const parts: string[] = [];
      const usage = await claudeTurn(
        "opus",
        [
          { role: "system", content: "You are Chief." },
          { role: "user", content: "One" },
          { role: "assistant", content: "Two" },
          { role: "user", content: "/cost", ...(images && { images }) },
        ] as Message[],
        new AbortController().signal,
        (part) => parts.push(part),
        extras,
      );
      return { parts, usage };
    };
    assert.deepEqual(await turn(), {
      parts: ["Hel", "lo"],
      usage: { input: 12, output: 2, cached: 4 },
    });
    const args = readFileSync(dir + "/args", "utf8");
    assert.match(args, /\[--tools\]\n\[\]\n/);
    assert.match(args, /\[--setting-sources\]\n\[\]\n/);
    assert.match(args, /\[--system-prompt\]\n\[You are Chief\.\]/);
    const sent = () =>
      JSON.parse(readFileSync(dir + "/prompt", "utf8")).message.content;
    const prompt: string = sent()[0].text;
    assert.match(prompt, /"content":"One".*"content":"Two"/);
    assert.ok(prompt.endsWith("\n/cost") && !prompt.startsWith("/"));
    assert.ok(!existsSync(readFileSync(dir + "/folder", "utf8").trim()));

    // It thinks as long as the person chose. On a call it always hurries.
    assert.doesNotMatch(args, /\[--effort\]/);
    await turn({ effort: "xhigh" });
    assert.match(
      readFileSync(dir + "/args", "utf8"),
      /\[--effort\]\n\[xhigh\]\n/,
    );

    // What it may use is listed, and nothing else is allowed.
    const doing: string[] = [];
    const { parts } = await turn(
      {
        web: true,
        sites: ["example.com"],
        doing: (what: string) => doing.push(what),
        tools: [
          {
            name: "notes_find",
            service: "Notes",
            description: "Finds notes",
            parameters: { type: "object", properties: {} },
            run: async () => "",
          },
        ],
      },
      [{ type: "image/png", data: "AAAA" }],
    );
    assert.deepEqual(parts, ["Looking.", "\n\nHel", "lo"]);
    assert.deepEqual(doing, ["Checking Notes…", "Searching the web…"]);
    const allowed = readFileSync(dir + "/args", "utf8");
    assert.match(allowed, /\[--tools\]\n\[WebSearch,WebFetch\]\n/);
    assert.match(
      allowed,
      /\[--allowedTools\]\n\[WebSearch,WebFetch\(domain:example\.com\),mcp__posse__notes_find\]\n/,
    );
    assert.deepEqual(sent()[0], {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAAA" },
    });
    // The way back into Posse is in a private file and closes with the reply.
    const { url, headers } = JSON.parse(
      readFileSync(dir + "/connection", "utf8"),
    ).mcpServers.posse;
    assert.ok(!allowed.includes(headers.Authorization.slice(7)));
    await assert.rejects(fetch(url, { method: "POST", headers }));

    // On a call the next answer is started before anything is said.
    rmSync(dir + "/prompt");
    expect("opus", "You are Chief.");
    await delay(150);
    assert.ok(!existsSync(dir + "/prompt"));
    writeFileSync(dir + "/args", "");
    assert.deepEqual((await turn({ quick: true })).parts, ["Hel", "lo"]);
    assert.equal(readFileSync(dir + "/args", "utf8"), "", "already running");
    expect("opus", "You are Chief.");
    dismiss();

    writeFileSync(dir + "/limit", "");
    await assert.rejects(turn(), /reached your Claude plan’s limit.*resets/);
    // A key in Claude Code would be billed by use, so it doesn't count.
    writeFileSync(dir + "/flag", '{"loggedIn":true,"authMethod":"api_key"}');
    assert.equal((await claudeStatus()).claude, false);
    await assert.rejects(turn(), /isn’t connected/);
  },
);
