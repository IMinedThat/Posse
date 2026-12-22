import test from "node:test";
import assert from "node:assert/strict";
import { official, formFor, toolQuery } from "../controller/official.ts";
test("guided tool input requires the inspected publisher and exact tool", () => {
  for (const [, url, , tool, kind] of official) {
    if (!tool) continue;
    const exact = { url, tool };
    assert.equal(formFor(exact)?.[4], kind);
    assert.equal(formFor({ url: url + ".example.org", tool }), undefined);
    assert.equal(formFor({ url, tool: tool + "x" }), undefined);
    assert.deepEqual(
      JSON.parse(toolQuery(exact, '  "hello" ')),
      kind === "query" ? { query: '"hello"' } : {},
    );
    assert.equal(
      toolQuery({ url, tool: "different" }, '{"raw":1}'),
      '{"raw":1}',
    );
  }
});
