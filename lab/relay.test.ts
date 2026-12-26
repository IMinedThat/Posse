import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { serve } from "../controller/relay.ts";
import { Approvals, execute } from "../controller/composio-api.ts";
import { apps } from "../controller/app-catalog.ts";
import type { Tool } from "../controller/inference.ts";

const review = { id: "one", title: "Send" };
const until = async (check: () => unknown, what: string) => {
  for (let i = 0; i < 800; i++) {
    if (check()) return;
    await delay(10);
  }
  assert.fail(what);
};

test("a question ends as soon as the program stops waiting for it", async (t) => {
  const approvals = new Approvals();
  const stop = new AbortController();
  t.after(() => {
    stop.abort();
    relay.close();
  });
  const tool: Tool = {
    name: "send",
    service: "Mail",
    about: () => ({ title: "Send" }),
    write: true,
    description: "Sends one invented message.",
    parameters: { type: "object", properties: {} },
    run: async (_args, signal) => {
      await approvals.wait("a", review, signal);
      return "Sent";
    },
  };
  let relay = await serve([tool], stop.signal);
  const post = (body: object, signal?: AbortSignal) =>
    fetch(relay.url, {
      method: "POST",
      signal,
      headers: { authorization: "Bearer " + relay.token },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
  const call = (id: number, signal?: AbortSignal) =>
    post({ id, method: "tools/call", params: { name: "send" } }, signal);
  const asked = () => until(() => approvals.waiting().a, "nothing was asked");
  const closed = async (how: string) => {
    await until(() => !approvals.waiting().a, how + " left the question open");
    assert.throws(() => approvals.decide("a", "one", true), how);
  };

  // An answer in time still reaches the program that asked.
  const answered = call(1);
  await asked();
  approvals.decide("a", "one", true);
  assert.match(await (await answered).text(), /Sent/);

  // It hangs up.
  const gone = new AbortController();
  const dropped = call(2, gone.signal).catch(() => "dropped");
  await asked();
  gone.abort();
  await closed("Hanging up");
  assert.equal(await dropped, "dropped");

  // It says so in a message of its own and leaves the request open, as the
  // protocol asks for. A message about another request changes nothing.
  const cancelled = call(3);
  await asked();
  const cancel = (requestId: unknown) =>
    post({ method: "notifications/cancelled", params: { requestId } });
  assert.equal((await cancel(99)).status, 202);
  assert.equal((await cancel(undefined)).status, 202);
  assert.ok(approvals.waiting().a, "another request's message");
  assert.equal((await cancel(3)).status, 202);
  await closed("A cancelled request");
  assert.doesNotMatch(await (await cancelled).text(), /Sent/);

  // The reply is over, whatever the reason.
  const over = call(4).catch(() => {});
  await asked();
  relay.close();
  await closed("The end of the reply");
  await over;

  relay = await serve([tool], stop.signal);
  const stopped = call(5).catch(() => {});
  await asked();
  stop.abort();
  await closed("Stop");
  await stopped;
});

test("a second or late answer changes nothing and says what happened", async () => {
  const approvals = new Approvals(30);
  const signal = new AbortController().signal;
  // Two windows, or a double click.
  let sent = 0;
  const once = approvals.wait("a", review, signal).then(() => sent++);
  approvals.decide("a", "one", true);
  assert.throws(
    () => approvals.decide("a", "one", true),
    /already said yes.*changes nothing/i,
  );
  await once;
  assert.equal(sent, 1);
  const no = approvals.wait("a", { ...review, id: "two" }, signal);
  approvals.decide("a", "two", false);
  assert.throws(
    () => approvals.decide("a", "two", true),
    /already discarded.*nothing was changed/i,
  );
  await assert.rejects(no, /Not approved/);
  // Its time ran out, its reply ended, or Posse was restarted.
  await assert.rejects(
    approvals.wait("a", { ...review, id: "three" }, signal),
    /nobody answered/,
  );
  const reply = new AbortController();
  const ended = approvals.wait("a", { ...review, id: "four" }, reply.signal);
  reply.abort();
  await assert.rejects(ended);
  for (const id of ["three", "four", "unknown"])
    assert.throws(
      () => approvals.decide("a", id, true),
      /too late and changed nothing/i,
      id,
    );
  // Another bot learns nothing about it.
  assert.throws(() => approvals.decide("b", "one", true), /too late/i);
});

test(
  "a yes can't act once a Claude reply is over",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/late-yes-");
    const env = process.env;
    process.env = {
      ...env,
      PATH: dir,
      HOME: dir,
      PERSONAL_AI_DATA: dir,
      TEST_WORKSPACE: "0",
      TEST_RUN: randomUUID(),
    };
    t.after(() => {
      process.env = env;
      rmSync(dir, { recursive: true, force: true });
    });
    // A stand-in for Claude Code. It asks for one change and then runs out of
    // time, stops waiting and finishes anyway, or waits for as long as it may.
    writeFileSync(
      dir + "/claude",
      `#!/bin/sh
if [ "$1" = auth ];then echo '{"loggedIn":true,"authMethod":"claude.ai"}';exit;fi
read -r line
for a in "$@";do case "$a" in *.json) f="$a";;esac;done
url=$(/usr/bin/sed 's/.*"url":"\\([^"]*\\)".*/\\1/' "$f")
key=$(/usr/bin/sed 's/.*"Authorization":"\\([^"]*\\)".*/\\1/' "$f")
ask() { /usr/bin/curl -s -m "$1" -H "Authorization: $key" -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"send","arguments":{}}}' "$url" >/dev/null 2>&1; }
if [ -f "$HOME/impatient" ];then
ask 0.3
echo '{"type":"result","subtype":"success","is_error":false,"result":"The mail tool timed out."}'
exit 0
fi
ask 20 &
wait
echo '{"type":"result","subtype":"success","is_error":false,"result":"Sent."}'
`,
      { mode: 0o700 },
    );
    const { claudeTurn, keepClaude } = await import("../controller/claude.ts");
    keepClaude();
    const mail = apps.find((a) => a.id === "gmail")!;
    const action = mail.actions.find((x) => x.slug === "GMAIL_SEND_EMAIL")!;
    async function reply(limit: number, act?: (stop: () => void) => unknown) {
      const approvals = new Approvals();
      let sent = 0;
      const tool: Tool = {
        name: "send",
        service: "Mail",
        about: () => ({ title: "Send" }),
        write: true,
        description: "Sends one invented message.",
        parameters: { type: "object", properties: {} },
        run: (_args, signal) =>
          execute(
            "fixture",
            {
              app: "gmail",
              user: "someone",
              id: "account",
              label: "Invented",
              active: true,
              remote: "ca_fixture",
            },
            action,
            { recipient_email: "a@example.test", subject: "Hi", body: "Hi" },
            "ask",
            async () => {},
            () => approvals.wait("a", review, signal),
            signal,
            async (_key, path) => {
              if (!path.endsWith("/execute")) return { session_id: "s" };
              sent++;
              return { result_type: "completed", data: {} };
            },
          ),
      };
      const stop = new AbortController();
      const turn = claudeTurn(
        "claude-opus-5-6",
        [{ role: "user", content: "Send it" }],
        stop.signal,
        () => {},
        { tools: [tool], within: limit },
      ).then(
        () => "finished",
        (e: Error) => e.message,
      );
      if (act) {
        await until(() => approvals.waiting().a, "nothing was asked");
        await act(() => stop.abort());
        if (approvals.waiting().a) approvals.decide("a", "one", true);
      }
      const outcome = await turn;
      // Within a second of the end, and a yes after that does nothing.
      await delay(100);
      const open = !!approvals.waiting().a;
      if (open) approvals.decide("a", "one", true);
      else
        assert.throws(
          () => approvals.decide("a", "one", true),
          /changed nothing|changes nothing/,
        );
      await delay(50);
      return { outcome, open, sent };
    }
    // An answer in time works.
    assert.deepEqual(await reply(20000, () => {}), {
      outcome: "finished",
      open: false,
      sent: 1,
    });
    // It ran out of time.
    const late = await reply(500);
    assert.deepEqual([late.open, late.sent], [false, 0]);
    assert.notEqual(late.outcome, "finished");
    // Someone pressed Stop.
    const stopped = await reply(20000, (stop) => stop());
    assert.deepEqual([stopped.open, stopped.sent], [false, 0]);
    // It stopped waiting for the tool and finished without it.
    writeFileSync(dir + "/impatient", "");
    assert.deepEqual(await reply(20000), {
      outcome: "finished",
      open: false,
      sent: 0,
    });
  },
);
