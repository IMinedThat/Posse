import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  ended,
  endings,
  refusedWith,
  ReplyError,
  type Reason,
} from "../controller/endings.ts";
import { describe, feeling, presence } from "../ui/presence.ts";

const reasons = Object.keys(endings) as Reason[];

test("every reason has a sentence of its own, and none blames the wrong thing", () => {
  const said = reasons.map((r) => endings[r].text);
  assert.equal(new Set(said).size, said.length);
  for (const r of reasons) {
    const { text, label } = endings[r];
    assert.ok(text.trim() && text.length < 200, r);
    assert.ok(label.length <= 24, r + " has to fit on a bot's row");
  }
  for (const r of ["time", "unknown", "busy", "limit"] as const)
    assert.doesNotMatch(endings[r].text, /connection|bot settings/i, r);
  assert.match(endings.time.text, /too long/);
});

test("a bot asks for attention only when the person can put it right", () => {
  const row = (reason?: Reason, status = "error") =>
    presence({ ended: { status, reason } });
  assert.deepEqual(
    reasons.filter((r) => row(r).signal === "review"),
    ["limit", "signin", "model", "help", "unconfirmed"],
  );
  for (const r of reasons.filter((r) => r !== "stopped")) {
    assert.equal(row(r).label, endings[r].label);
    // It failed either way, and the face says so.
    assert.equal(feeling(row(r)), "stuck", r);
  }
  // Replies from before reasons were kept, and from a restart.
  assert.equal(row().label, "Couldn’t reply");
  assert.equal(row(undefined, "interrupted").label, "Reply interrupted");
  assert.equal(row("restart", "interrupted").signal, "");
  assert.equal(row("unconfirmed", "interrupted").signal, "review");
  // A stop is calm, whatever is kept with it.
  assert.deepEqual(row("stopped", "cancelled"), {
    signal: "",
    label: "Stopped",
    stale: false,
  });
  // A newer version may know a reason this window doesn't.
  assert.equal(row("something new" as Reason).label, "Couldn’t reply");
  // Work that is going on again comes first.
  const again = presence({
    ended: { status: "error", reason: "limit" },
    status: "running",
  });
  assert.deepEqual([again.signal, again.label], ["working", "Working"]);
  assert.equal(feeling(again), undefined);
  // What ended before the connection was lost has still ended.
  const lost = presence({ ended: { status: "error" }, online: false });
  assert.equal(describe(lost), "Couldn’t reply");
});

test("a service's refusal says who can put it right", () => {
  for (const [status, reason] of [
    [401, "signin"],
    [403, "signin"],
    [404, "model"],
    [402, "limit"],
    [429, "limit"],
    [500, "busy"],
    [503, "busy"],
    [529, "busy"],
    [400, "unknown"],
    [undefined, "unknown"],
  ] as const)
    assert.equal(refusedWith(status).reason, reason, String(status));
});

test("whatever goes wrong is told as one of the reasons", async () => {
  const known = new ReplyError("limit", "It resets on Monday.");
  assert.equal(ended(known), known);
  assert.equal(new ReplyError("time").message, endings.time.text);
  const late = AbortSignal.timeout(1);
  while (!late.aborted) await delay(5);
  assert.equal(ended(late.reason).reason, "time");
  const offline = await fetch("http://127.0.0.1:1").catch((e) => e);
  assert.equal(ended(offline).reason, "busy");
  // A fault of its own isn't somebody else's, and its words stay inside.
  for (const e of [
    new TypeError("Cannot read properties of undefined"),
    Error("secret details"),
    "text",
    undefined,
  ]) {
    assert.equal(ended(e).reason, "unknown");
    assert.equal(ended(e).message, endings.unknown.text);
  }
});
