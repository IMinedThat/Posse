import assert from "node:assert/strict";
import { test } from "node:test";
import { read } from "../controller/personal-vault-import.ts";

test("the .env limit counts entries, including malformed ones, and skips comments", () => {
  const full = Array.from({ length: 1000 }, (_, i) => `ITEM_${i}=sample`).join(
    "\n",
  );
  for (const tail of ["", "\n", "\r\n  # end\r\n  "]) {
    const { found, skipped } = read(".env", full + tail);
    assert.equal(found.length, 1000);
    assert.deepEqual(skipped, []);
  }
  for (const extra of ["MORE=sample", "bad line"])
    assert.throws(() => read("sample.env", full + "\n# end\n" + extra), /1000/);
});
