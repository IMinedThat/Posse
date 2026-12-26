import { test } from "node:test";
import assert from "node:assert/strict";
import { readAddress } from "../controller/connector-address.ts";
import { suggest } from "../controller/connector-suggest.ts";
import { official } from "../controller/official.ts";
import { find } from "../ui/market-find.ts";
import { starters } from "../ui/starter-skills.ts";
import { safeTask } from "../controller/procedure-check.ts";

test("server settings yield only a public address, never commands or headers", () => {
  const settings = JSON.stringify({
    mcpServers: {
      notes: {
        url: "notes.example.test/mcp",
        headers: { Authorization: "discard-me" },
      },
    },
  });
  const parsed = readAddress(settings);
  assert.equal(parsed.url, "https://notes.example.test/mcp");
  assert(!JSON.stringify(parsed).includes("discard-me"));
  for (const raw of [
    "npx example",
    "http://notes.example.test",
    "https://127.1",
    "https://[::1]",
    "localhost",
    "site.local",
    "host.internal",
    "https://user:pass@example.test",
    "https://example.test?key=x",
    "example.test:444",
    "example.test/#secret",
    "a..test",
    '{"command":"node","url":"https://example.test"}',
    '{"servers":{"a":{},"b":{}}}',
  ]) {
    assert(readAddress(raw).problem, raw);
    assert.equal(readAddress(raw).url, undefined);
  }
  for (const e of official) assert.equal(readAddress(e.url).known, e.name);
});
test("recommendations respect exclusions, installed services and named tasks", () => {
  const list = suggest(
    {
      role: "Software engineer",
      instructions: "Never use github. Schedule meetings.",
      tasks: [{ name: "Notes", steps: "Requires: Granola" }],
    },
    ["Google Calendar"],
  );
  assert.equal(list[0].name, "Granola");
  assert(!list.some((s) => ["GitHub", "Google Calendar"].includes(s.name)));
  assert(list.some((s) => s.name === "Wispr Flow"));
  for (const s of starters) assert(safeTask(s.name + "\n" + s.steps));
});
test("search ranks names, understands aliases and ignores inherited properties", () => {
  assert.equal(find(official, "flow wispr")[0].name, "Wispr Flow");
  assert.equal(find(official, "whisper")[0].name, "Wispr Flow");
  assert.equal(find(official, "gíthub")[0].name, "GitHub");
  assert.deepEqual(find(official, "constructor"), []);
  assert.deepEqual(find(official, "no such catalog entry"), []);
});
