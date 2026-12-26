import assert from "node:assert/strict";
import test from "node:test";
import { decodeBase64 } from "../ui/base64.ts";

function checkBytes() {
  for (const size of [0, 1, 2, 3, 256, 65537]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
    const encoded = Buffer.from(bytes).toString("base64");
    assert.deepEqual(decodeBase64(encoded), bytes);
    assert.deepEqual(decodeBase64(encoded.replace(/=+$/, "")), bytes);
  }
  assert.deepEqual(decodeBase64(" \t+/\n8=\r"), Uint8Array.of(251, 255));
  for (const invalid of ["A", "A===", "AA=", "AB=C", "AA==AA==", "_-!!"])
    assert.throws(() => decodeBase64(invalid), invalid);
}

test("base64 preserves binary files and rejects malformed input", checkBytes);

test("web views without native decoding get the same bytes and errors", (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64");
  t.after(() => {
    if (descriptor) Object.defineProperty(Uint8Array, "fromBase64", descriptor);
    else Reflect.deleteProperty(Uint8Array, "fromBase64");
  });
  Object.defineProperty(Uint8Array, "fromBase64", {
    configurable: true,
    value: undefined,
  });
  checkBytes();

  // Exercise dispatch even on Node versions that only have atob.
  const native = t.mock.fn((input: string) => {
    if (input !== "TQ==") throw new SyntaxError("bad input");
    return Uint8Array.of(77);
  });
  Object.defineProperty(Uint8Array, "fromBase64", { value: native });
  assert.deepEqual(decodeBase64("TQ=="), Uint8Array.of(77));
  assert.throws(() => decodeBase64("!"), SyntaxError);
  assert.equal(native.mock.callCount(), 2);
});
