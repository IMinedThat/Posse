import assert from "node:assert/strict";
import test from "node:test";
import type { AppAction } from "../controller/app-actions.ts";
import { apps } from "../controller/app-catalog.ts";
import {
  certainly,
  explain,
  Failed,
  quoted,
  readable,
  Refusal,
  trouble,
  turnedDown,
  Unchanged,
  Unsure,
  verdict,
} from "../controller/app-results.ts";
import { ConnectionError, NotSent } from "../controller/native.ts";

const act = (slug: string) =>
  apps.flatMap((a) => a.actions).find((t) => t.slug === slug)!;
const send = act("GMAIL_SEND_EMAIL");
const find = act("GMAIL_FETCH_EMAILS");
// Posse doesn't know whether this is one request or several.
const slack = act("SLACK_SEND_MESSAGE");

test("the words of a service say what helps, and doubt always wins", () => {
  for (const [said, kind] of [
    ["Request had insufficient authentication scopes.", "scope"],
    ['{"code":403,"reason":"ACCESS_TOKEN_SCOPE_INSUFFICIENT"}', "scope"],
    ["403 Client Error: Resource not accessible by integration", "scope"],
    ["missing_scope", "scope"],
    [
      '{"error":{"code":403,"message":"The caller does not have permission"}}',
      "forbidden",
    ],
    ["insufficientFilePermissions", "forbidden"],
    ["invalid_grant", "signin"],
    ["401 Client Error: Unauthorized", "signin"],
    ["No connected account found for this user and toolkit", "signin"],
    ["403: API rate limit exceeded", "limit"],
    ['{"status_code": 429}', "limit"],
    ["HTTP 404: notFound", "missing"],
    ['{"code": 400, "message": "Unable to parse range"}', "invalid"],
    // It may have been done.
    ["504 Gateway Timeout", "busy"],
    ["Request timed out: 403 Forbidden", "busy"],
    ['{"code":503,"message":"Backend Error"}', "busy"],
    ["read ECONNRESET", "busy"],
    ["Tool execution failed", "unknown"],
    ["", "unknown"],
    [undefined, "unknown"],
    [{ message: "odd" }, "unknown"],
    // A number in someone's title is no status.
    ["Could not handle “Room 404 is closed”", "unknown"],
    ["Issue 403 looks odd", "unknown"],
  ] as const)
    assert.equal(trouble(said), kind, JSON.stringify(said));
  assert.equal(trouble("", 403), "forbidden");
  assert.equal(trouble("", 408), "busy");
  assert.equal(trouble("", 409), "unknown");
});
test("only a clear no to a single request means that nothing was changed", () => {
  const failed = (error: unknown) => ({
    result_type: "failed",
    data: {},
    error,
  });
  const scope = failed("insufficient authentication scopes");
  assert.ok(verdict(send, scope) instanceof Unchanged);
  assert.ok(verdict(send, scope) instanceof NotSent);
  assert.ok(verdict(slack, scope) instanceof Unsure);
  assert.ok(verdict(find, scope) instanceof Failed);
  for (const odd of [
    failed("timed out"),
    failed("something"),
    failed(null),
    null,
    undefined,
    "text",
    {},
    { result_type: "completed", error: "odd" },
    { result_type: "completed", data: { successful: false } },
    // It ran, and only its answer was held back.
    { result_type: "blocked", log_id: "log" },
    { result_type: "something new" },
  ]) {
    const how = verdict(send, odd);
    assert.ok(how instanceof Unsure, JSON.stringify(odd));
    assert.ok(!(how instanceof NotSent));
  }
  for (const before of [
    { result_type: "blocked", reason: "hook" },
    { result_type: "input_required" },
  ])
    for (const action of [send, slack])
      assert.ok(verdict(action, before) instanceof NotSent);
  assert.equal(
    verdict(send, { result_type: "completed", data: {} }),
    undefined,
  );
  for (const app of apps)
    for (const action of app.actions)
      if (certainly(action, "scope")) assert.ok(action.write, action.slug);
  assert.ok(!certainly(send, "busy") && !certainly(send, "unknown"));
});
test("Composio’s own no comes before the app only for its key, plan and size", () => {
  const no = (action: AppAction, status: number, said = "") =>
    turnedDown(action, new Refusal(status, said, "Composio said no."));
  for (const status of [401, 402, 413])
    assert.ok(no(slack, status) instanceof NotSent, String(status));
  for (const status of [403, 404, 410, 422, 429]) {
    assert.ok(no(send, status) instanceof NotSent, String(status));
    assert.ok(no(slack, status) instanceof Unsure, String(status));
  }
  for (const status of [400, 408, 409, 418])
    assert.ok(no(send, status) instanceof Unsure, String(status));
  assert.ok(no(send, 400, "Connected account is expired") instanceof Unchanged);
  assert.ok(no(send, 403, "upstream timed out") instanceof Unsure);
  assert.equal(no(find, 400).message, "Composio said no.");
});
test("a person hears what to do, and a bot never gets an address or a pass", () => {
  const kinds = [
    "scope",
    "forbidden",
    "signin",
    "limit",
    "missing",
    "invalid",
    "busy",
    "unknown",
  ] as const;
  for (const kind of kinds) {
    assert.match(explain(kind, "Gmail", true), /^Nothing was changed\. Gmail /);
    assert.doesNotMatch(explain(kind, "Gmail", false), /Nothing was changed/);
  }
  // Signing in again is only offered where it helps.
  assert.deepEqual(
    kinds.filter((k) => /Sign in again/.test(explain(k, "Gmail", false))),
    ["scope", "signin"],
  );
  const long = quoted(
    "No\u202e at https://a.test/?token=abc " +
      "x".repeat(70) +
      " end".repeat(90),
  );
  assert.ok(long.length <= 200);
  assert.doesNotMatch(long, /token|https|xxx|\u202e/);
  assert.ok(new Failed("scope") instanceof ConnectionError);
});
test("an answer that isn’t everything says so", () => {
  assert.equal(readable({ ok: true }), '{"ok":true}');
  assert.equal(readable(undefined), '{"completed":true}');
  assert.match(readable({ data: { nextPageToken: "x" } }), /more results/);
  assert.doesNotMatch(readable({ nextPageToken: "" }), /Posse/);
  const long = readable({ text: "a".repeat(30000), nextPageToken: "x" });
  assert.equal(long.length, 16000);
  assert.match(long, /only its start is here.*more results/);
});
