import { test } from "node:test";
import assert from "node:assert/strict";
import { mask } from "../ui/transcript.tsx";
import { points } from "../ui/plot.tsx";
test("review copy omits common credentials, attachments and addresses", () => {
  const value = mask(
    "> File: file.txt\n> hidden\n\nSafe mail@example.org https://example.org/hidden\nAPI_key: hidden\nBearer hidden123456",
  );
  assert.match(value, /Safe/);
  assert.doesNotMatch(value, /hidden|example|file.txt/);
});
test("inline plots accept finite bounded values and never execute instructions", () => {
  assert.equal(points('[{"label":"A","value":2}]')?.[0].value, 2);
  for (const bad of [
    "bad",
    "[]",
    '[{"label":"A","value":1e999}]',
    JSON.stringify(Array(41).fill({ label: "A", value: 1 })),
  ])
    assert.equal(points(bad), undefined);
});
