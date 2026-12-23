import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approved,
  endpoint,
  publicAddress,
  shape,
} from "../controller/remote.ts";
test("custom endpoints exclude non-HTTPS locations and URL credentials", () => {
  for (const url of [
    "https://service.test:90/tool",
    "https://user:pass@docs.test",
    "https://docs.test/?key=x",
    "https://127.0.0.1/mcp",
    "http://example.org",
    "https://[::1]/",
    "https://x.localhost/",
    "https://x.local/",
    "https://2130706433/",
  ])
    assert.throws(() => endpoint(url));
  assert.equal(endpoint("https://developers.openai.com/mcp").pathname, "/mcp");
});
test("published DNS records must resolve to public unicast", () => {
  for (const address of [
    "0.0.0.0",
    "127.0.0.1",
    "169.254.169.254",
    "168.63.129.16",
    "10.0.0.1",
    "172.16.0.11",
    "192.168.3.4",
    "100.64.1.1",
    "::1",
    "fc00::1",
    "::ffff:127.0.0.1",
  ])
    assert.equal(publicAddress(address), false);
  assert.ok(publicAddress("1.1.1.1"));
});

test("a tool stays approved when only its wording changes", () => {
  const schema = {
    type: "object",
    description: "Old words",
    required: ["title"],
    properties: { title: { type: "string", description: "Old help" } },
  };
  const same = JSON.stringify(shape(schema));
  assert.match(same, /"title":\{"type":"string"\}/);
  assert.ok(!same.includes("Old"));
  assert.equal(
    JSON.stringify(
      shape({
        ...schema,
        description: "New",
        properties: { title: { type: "string", description: "New help" } },
      }),
    ),
    same,
  );
  assert.notEqual(
    JSON.stringify(
      shape({
        ...schema,
        properties: { ...schema.properties, send: { type: "boolean" } },
      }),
    ),
    same,
  );
  const tool = { fingerprint: "new", former: "old" } as never;
  assert.ok(approved(tool, "new") && approved(tool, "old"));
  assert.ok(!approved(tool, "other"));
});
